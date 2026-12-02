/**
 * OpenAI Chat Completions wire format: `POST /v1/chat/completions`.
 *
 * Only text chat is supported. Parsing is a whitelist: the fields below are read
 * and everything else is dropped, so unknown fields never reach a provider.
 * Error messages name the field but never quote its value.
 */
import { badRequest, unsupported, type GatewayError } from "../errors.ts";
import type { ChatMessage, ChatRequest, ChatResult, FinishReason, Usage } from "../types.ts";
import { isObject, optionalNumber, requireString } from "./util.ts";

export interface OpenAIRequest {
  chat: ChatRequest;
  /** stream_options.include_usage: send a final usage chunk. */
  includeUsage: boolean;
}

const ROLES: Readonly<Record<string, ChatMessage["role"]>> = {
  system: "system",
  developer: "system",
  user: "user",
  assistant: "assistant",
};

export function parseRequest(body: unknown): OpenAIRequest {
  if (!isObject(body)) throw badRequest("The request body must be a JSON object.");
  const model = requireString(body.model, "model");
  for (const field of ["tools", "functions", "tool_choice", "function_call"]) {
    if (body[field] !== undefined) throw unsupported("Tools and function calling are not supported by this gateway yet.");
  }
  if (body.n !== undefined && body.n !== null && body.n !== 1) throw unsupported("Only n = 1 is supported.");
  if (!Array.isArray(body.messages) || body.messages.length === 0) throw badRequest("messages must be a non-empty array.");

  const messages = body.messages.map((m: unknown, i: number): ChatMessage => {
    if (!isObject(m) || typeof m.role !== "string") throw badRequest(`messages[${i}] must be an object with a role.`);
    const role = ROLES[m.role];
    if (!role) {
      if (m.role === "tool" || m.role === "function") throw unsupported("Tool messages are not supported by this gateway yet.");
      throw badRequest(`messages[${i}].role is not a supported role.`);
    }
    if (m.tool_calls !== undefined) throw unsupported("Tool calls are not supported by this gateway yet.");
    return { role, content: textContent(m.content, `messages[${i}].content`) };
  });

  const chat: ChatRequest = { model, messages, stream: body.stream === true };
  const maxTokens = optionalNumber(body.max_completion_tokens, "max_completion_tokens") ?? optionalNumber(body.max_tokens, "max_tokens");
  if (maxTokens !== undefined) chat.maxTokens = positiveInt(maxTokens, "max_completion_tokens");
  const temperature = optionalNumber(body.temperature, "temperature");
  if (temperature !== undefined) chat.temperature = temperature;
  const topP = optionalNumber(body.top_p, "top_p");
  if (topP !== undefined) chat.topP = topP;
  const stop = parseStop(body.stop);
  if (stop) chat.stop = stop;

  const opts = body.stream_options;
  return { chat, includeUsage: chat.stream && isObject(opts) && opts.include_usage === true };
}

function textContent(content: unknown, where: string): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part: unknown) => {
        if (isObject(part) && part.type === "text") {
          if (typeof part.text === "string") return part.text;
          throw badRequest(`${where}: a text part needs a string "text" field.`);
        }
        throw unsupported("Only text content is supported; images, audio and files are not.");
      })
      .join("");
  }
  throw badRequest(`${where} must be a string or an array of text parts.`);
}

function parseStop(stop: unknown): string[] | undefined {
  if (stop === undefined || stop === null) return undefined;
  if (typeof stop === "string") return [stop];
  if (Array.isArray(stop) && stop.length <= 4 && stop.every((s) => typeof s === "string")) return stop as string[];
  throw badRequest("stop must be a string or an array of up to 4 strings.");
}

function positiveInt(n: number, field: string): number {
  if (!Number.isInteger(n) || n < 1) throw badRequest(`${field} must be a positive integer.`);
  return n;
}

// ---------- responses ----------

export interface ResponseMeta {
  id: string;
  created: number;
  model: string;
}

const FINISH: Readonly<Record<FinishReason, string>> = { stop: "stop", length: "length", error: "stop" };

const usageJson = (u: Usage) => ({
  prompt_tokens: u.inputTokens,
  completion_tokens: u.outputTokens,
  total_tokens: u.inputTokens + u.outputTokens,
});

export function renderCompletion(meta: ResponseMeta, result: ChatResult) {
  return {
    id: meta.id,
    object: "chat.completion",
    created: meta.created,
    model: meta.model,
    choices: [
      {
        index: 0,
        message: { role: "assistant", content: result.text, refusal: null },
        logprobs: null,
        finish_reason: FINISH[result.finishReason],
      },
    ],
    usage: usageJson(result.usage),
  };
}

/** Builds the SSE text for one streamed completion. */
export class StreamWriter {
  readonly #meta: ResponseMeta;
  readonly #includeUsage: boolean;

  constructor(meta: ResponseMeta, includeUsage: boolean) {
    this.#meta = meta;
    this.#includeUsage = includeUsage;
  }

  #chunk(delta: Record<string, unknown>, finishReason: string | null): string {
    const chunk: Record<string, unknown> = {
      id: this.#meta.id,
      object: "chat.completion.chunk",
      created: this.#meta.created,
      model: this.#meta.model,
      choices: [{ index: 0, delta, logprobs: null, finish_reason: finishReason }],
    };
    if (this.#includeUsage) chunk.usage = null;
    return `data: ${JSON.stringify(chunk)}\n\n`;
  }

  start(): string {
    return this.#chunk({ role: "assistant", content: "" }, null);
  }

  text(text: string): string {
    return text === "" ? "" : this.#chunk({ content: text }, null);
  }

  finish(reason: FinishReason, usage: Usage): string {
    let out = this.#chunk({}, FINISH[reason]);
    if (this.#includeUsage) {
      const chunk = { id: this.#meta.id, object: "chat.completion.chunk", created: this.#meta.created, model: this.#meta.model, choices: [], usage: usageJson(usage) };
      out += `data: ${JSON.stringify(chunk)}\n\n`;
    }
    return `${out}data: [DONE]\n\n`;
  }

  /** An error after the stream started: openai-node turns a top-level `error` key into an exception. */
  error(err: GatewayError): string {
    return `data: ${JSON.stringify(renderError(err))}\n\n`;
  }
}

export function renderError(err: GatewayError) {
  return { error: { message: err.message, type: err.code, param: null, code: err.code } };
}

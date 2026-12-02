/**
 * Anthropic Messages wire format: `POST /v1/messages`.
 *
 * Only text content blocks are supported. As with the OpenAI format, parsing is
 * a whitelist and error messages never quote values from the request.
 */
import { badRequest, unsupported, type GatewayError } from "../errors.ts";
import type { ChatMessage, ChatRequest, ChatResult, FinishReason, Usage } from "../types.ts";
import { isObject, optionalNumber, requireString } from "./util.ts";

export interface AnthropicRequest {
  chat: ChatRequest;
}

export function parseRequest(body: unknown): AnthropicRequest {
  if (!isObject(body)) throw badRequest("The request body must be a JSON object.");
  const model = requireString(body.model, "model");
  if (body.tools !== undefined || body.tool_choice !== undefined) {
    throw unsupported("Tools are not supported by this gateway yet.");
  }
  const maxTokens = optionalNumber(body.max_tokens, "max_tokens");
  if (maxTokens === undefined || !Number.isInteger(maxTokens) || maxTokens < 1) throw badRequest("max_tokens must be a positive integer.");
  if (!Array.isArray(body.messages) || body.messages.length === 0) throw badRequest("messages must be a non-empty array.");

  const messages: ChatMessage[] = [];
  if (body.system !== undefined) messages.push({ role: "system", content: blocksToText(body.system, "system") });
  body.messages.forEach((m: unknown, i: number) => {
    if (!isObject(m) || (m.role !== "user" && m.role !== "assistant")) throw badRequest(`messages[${i}].role must be "user" or "assistant".`);
    messages.push({ role: m.role, content: blocksToText(m.content, `messages[${i}].content`) });
  });

  const chat: ChatRequest = { model, messages, maxTokens, stream: body.stream === true };
  const temperature = optionalNumber(body.temperature, "temperature");
  if (temperature !== undefined) chat.temperature = temperature;
  const topP = optionalNumber(body.top_p, "top_p");
  if (topP !== undefined) chat.topP = topP;
  if (body.stop_sequences !== undefined) {
    if (!Array.isArray(body.stop_sequences) || !body.stop_sequences.every((s) => typeof s === "string")) {
      throw badRequest("stop_sequences must be an array of strings.");
    }
    if (body.stop_sequences.length > 0) chat.stop = body.stop_sequences as string[];
  }
  return { chat };
}

function blocksToText(content: unknown, where: string): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((block: unknown) => {
        if (isObject(block) && block.type === "text" && typeof block.text === "string") return block.text;
        throw unsupported("Only text content blocks are supported; images, documents and tool blocks are not.");
      })
      .join("");
  }
  throw badRequest(`${where} must be a string or an array of text blocks.`);
}

// ---------- responses ----------

export interface ResponseMeta {
  id: string;
  model: string;
}

const STOP: Readonly<Record<FinishReason, string>> = { stop: "end_turn", length: "max_tokens", error: "end_turn" };

export function renderMessage(meta: ResponseMeta, result: ChatResult) {
  return {
    id: meta.id,
    type: "message",
    role: "assistant",
    model: meta.model,
    content: [{ type: "text", text: result.text }],
    stop_reason: STOP[result.finishReason],
    stop_sequence: null,
    usage: { input_tokens: result.usage.inputTokens, output_tokens: result.usage.outputTokens },
  };
}

const sse = (event: string, data: Record<string, unknown>) => `event: ${event}\ndata: ${JSON.stringify({ type: event, ...data })}\n\n`;

/** Builds the SSE events for one streamed message. */
export class StreamWriter {
  readonly #meta: ResponseMeta;

  constructor(meta: ResponseMeta) {
    this.#meta = meta;
  }

  start(inputTokens: number): string {
    const message = {
      id: this.#meta.id,
      type: "message",
      role: "assistant",
      content: [],
      model: this.#meta.model,
      stop_reason: null,
      stop_sequence: null,
      usage: { input_tokens: inputTokens, output_tokens: 0 },
    };
    return sse("message_start", { message }) + sse("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
  }

  text(text: string): string {
    return text === "" ? "" : sse("content_block_delta", { index: 0, delta: { type: "text_delta", text } });
  }

  finish(reason: FinishReason, usage: Usage): string {
    return (
      sse("content_block_stop", { index: 0 }) +
      sse("message_delta", {
        delta: { stop_reason: STOP[reason], stop_sequence: null },
        usage: { input_tokens: usage.inputTokens, output_tokens: usage.outputTokens },
      }) +
      sse("message_stop", {})
    );
  }

  error(err: GatewayError): string {
    return sse("error", { error: renderError(err).error });
  }
}

const TYPES: Readonly<Record<number, string>> = {
  400: "invalid_request_error",
  401: "authentication_error",
  402: "billing_error",
  403: "permission_error",
  404: "not_found_error",
  413: "request_too_large",
  415: "invalid_request_error",
  429: "rate_limit_error",
  500: "api_error",
  502: "api_error",
  503: "overloaded_error",
  504: "timeout_error",
};

export function renderError(err: GatewayError) {
  return { type: "error" as const, error: { type: TYPES[err.status] ?? "api_error", message: err.message } };
}

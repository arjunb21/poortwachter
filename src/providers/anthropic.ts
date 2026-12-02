/**
 * Anthropic Messages API (`POST {base}/v1/messages`), with the company's own API key.
 *
 * Uses API version 2026-10-21, which removed temperature, top_p and top_k: they
 * are not sent (sending them would be a 400). The key goes in `Authorization:
 * Bearer`, the header the current docs and SDKs use.
 */
import type { ChatRequest, ChatResult, FinishReason, StreamEvent, Usage } from "../types.ts";
import { apiKey, estimateTokens, num, parseLine, post, readJson, sse } from "./http.ts";
import { ProviderError, type Provider, type ProviderCall } from "./types.ts";

export const ANTHROPIC_VERSION = "2026-10-21";
/** Anthropic requires max_tokens; used when the app did not set one. */
const DEFAULT_MAX_TOKENS = 1024;

export class AnthropicProvider implements Provider {
  readonly name: string;
  readonly #baseUrl: string;
  readonly #keyEnv: string;
  readonly #timeoutMs: number;

  constructor(name: string, options: { baseUrl: string; apiKeyEnv: string; timeoutMs: number }) {
    this.name = name;
    this.#baseUrl = options.baseUrl;
    this.#keyEnv = options.apiKeyEnv;
    this.#timeoutMs = options.timeoutMs;
  }

  #send(call: ProviderCall, stream: boolean): Promise<Response> {
    const key = apiKey(this.name, this.#keyEnv);
    return post(
      this.name,
      `${this.#baseUrl}/v1/messages`,
      { authorization: `Bearer ${key}`, "anthropic-version": ANTHROPIC_VERSION },
      body(call.model, call.request, stream),
      AbortSignal.any([call.signal, AbortSignal.timeout(this.#timeoutMs)]),
    );
  }

  async complete(call: ProviderCall): Promise<ChatResult> {
    const data = await readJson(this.name, await this.#send(call, false));
    const blocks = Array.isArray(data.content) ? (data.content as Record<string, unknown>[]) : [];
    const text = blocks.map((b) => (b.type === "text" && typeof b.text === "string" ? b.text : "")).join("");
    const u = (data.usage ?? {}) as Record<string, unknown>;
    return { text, finishReason: finish(data.stop_reason), usage: usage(num(u.input_tokens), num(u.output_tokens), call.request, text) };
  }

  async *stream(call: ProviderCall): AsyncGenerator<StreamEvent> {
    const res = await this.#send(call, true);
    let text = "";
    let input: number | undefined;
    let output: number | undefined;
    let reason: FinishReason = "stop";
    for await (const event of sse(this.name, res)) {
      const data = parseLine(this.name, event.data);
      const type = data.type ?? event.event;
      if (type === "error") throw new ProviderError(`${this.name} reported an error during the stream`, { retryable: false });
      if (type === "message_start") {
        const u = ((data.message as Record<string, unknown> | undefined)?.usage ?? {}) as Record<string, unknown>;
        input = num(u.input_tokens) ?? input;
        output = num(u.output_tokens) ?? output;
      } else if (type === "content_block_delta") {
        const delta = data.delta as { type?: unknown; text?: unknown } | undefined;
        if (delta?.type === "text_delta" && typeof delta.text === "string" && delta.text !== "") {
          text += delta.text;
          yield { type: "text", text: delta.text };
        }
      } else if (type === "message_delta") {
        const u = (data.usage ?? {}) as Record<string, unknown>;
        // Usage in message_delta is cumulative.
        input = num(u.input_tokens) ?? input;
        output = num(u.output_tokens) ?? output;
        reason = finish((data.delta as { stop_reason?: unknown } | undefined)?.stop_reason);
      } else if (type === "message_stop") {
        yield { type: "done", finishReason: reason, usage: usage(input, output, call.request, text) };
        return;
      }
    }
    throw new ProviderError(`${this.name} ended the stream early`, { retryable: false });
  }
}

function body(model: string, r: ChatRequest, stream: boolean) {
  const system = r.messages.filter((m) => m.role === "system").map((m) => m.content);
  const out: Record<string, unknown> = { model, max_tokens: r.maxTokens ?? DEFAULT_MAX_TOKENS };
  if (system.length > 0) out.system = system.join("\n\n");
  out.messages = r.messages.filter((m) => m.role !== "system").map((m) => ({ role: m.role, content: m.content }));
  if (r.stop) out.stop_sequences = r.stop;
  out.stream = stream;
  return out;
}

const finish = (reason: unknown): FinishReason => (reason === "max_tokens" ? "length" : "stop");

function usage(input: number | undefined, output: number | undefined, request: ChatRequest, text: string): Usage {
  if (input !== undefined && output !== undefined) return { inputTokens: input, outputTokens: output, estimated: false };
  return {
    inputTokens: input ?? estimateTokens(request.messages.map((m) => m.content).join("\n")),
    outputTokens: output ?? estimateTokens(text),
    estimated: true,
  };
}

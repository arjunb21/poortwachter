/** OpenAI Chat Completions (`POST {base}/chat/completions`), with the company's own API key. */
import type { ChatRequest, ChatResult, FinishReason, StreamEvent, Usage } from "../types.ts";
import { apiKey, estimateTokens, num, parseLine, post, readJson, sse } from "./http.ts";
import { ProviderError, type Provider, type ProviderCall } from "./types.ts";

export class OpenAIProvider implements Provider {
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
      `${this.#baseUrl}/chat/completions`,
      { authorization: `Bearer ${key}` },
      body(call.model, call.request, stream),
      AbortSignal.any([call.signal, AbortSignal.timeout(this.#timeoutMs)]),
    );
  }

  async complete(call: ProviderCall): Promise<ChatResult> {
    const data = await readJson(this.name, await this.#send(call, false));
    const choice = (data.choices as Record<string, unknown>[] | undefined)?.[0];
    const content = (choice?.message as { content?: unknown } | undefined)?.content;
    const text = typeof content === "string" ? content : "";
    return { text, finishReason: finish(choice?.finish_reason), usage: usage(data.usage, call.request, text) };
  }

  async *stream(call: ProviderCall): AsyncGenerator<StreamEvent> {
    const res = await this.#send(call, true);
    let text = "";
    let reason: FinishReason = "stop";
    let reported: unknown;
    for await (const event of sse(this.name, res)) {
      if (event.data === "[DONE]") {
        yield { type: "done", finishReason: reason, usage: usage(reported, call.request, text) };
        return;
      }
      const chunk = parseLine(this.name, event.data);
      if (event.event === "error" || chunk.error !== undefined) {
        throw new ProviderError(`${this.name} reported an error during the stream`, { retryable: false });
      }
      if (chunk.usage) reported = chunk.usage;
      const choice = (chunk.choices as Record<string, unknown>[] | undefined)?.[0];
      const content = (choice?.delta as { content?: unknown } | undefined)?.content;
      if (typeof content === "string" && content !== "") {
        text += content;
        yield { type: "text", text: content };
      }
      if (choice?.finish_reason) reason = finish(choice.finish_reason);
    }
    throw new ProviderError(`${this.name} ended the stream early`, { retryable: false });
  }
}

function body(model: string, r: ChatRequest, stream: boolean) {
  const out: Record<string, unknown> = { model, messages: r.messages.map((m) => ({ role: m.role, content: m.content })), stream };
  if (stream) out.stream_options = { include_usage: true };
  if (r.maxTokens !== undefined) out.max_completion_tokens = r.maxTokens;
  if (r.temperature !== undefined) out.temperature = r.temperature;
  if (r.topP !== undefined) out.top_p = r.topP;
  if (r.stop) out.stop = r.stop;
  return out;
}

const finish = (reason: unknown): FinishReason => (reason === "length" ? "length" : "stop");

function usage(reported: unknown, request: ChatRequest, output: string): Usage {
  const u = (reported ?? {}) as Record<string, unknown>;
  const input = num(u.prompt_tokens);
  const out = num(u.completion_tokens);
  if (input !== undefined && out !== undefined) return { inputTokens: input, outputTokens: out, estimated: false };
  return {
    inputTokens: input ?? estimateTokens(request.messages.map((m) => m.content).join("\n")),
    outputTokens: out ?? estimateTokens(output),
    estimated: true,
  };
}

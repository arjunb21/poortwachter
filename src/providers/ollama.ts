/** Ollama's native chat API (`POST /api/chat`): local models, no API key. */
import type { ChatRequest, ChatResult, FinishReason, StreamEvent, Usage } from "../types.ts";
import { estimateTokens, ndjson, num, post, readJson } from "./http.ts";
import { ProviderError, type Provider, type ProviderCall } from "./types.ts";

export class OllamaProvider implements Provider {
  readonly name: string;
  readonly #baseUrl: string;
  readonly #timeoutMs: number;

  constructor(name: string, options: { baseUrl: string; timeoutMs: number }) {
    this.name = name;
    this.#baseUrl = options.baseUrl;
    this.#timeoutMs = options.timeoutMs;
  }

  #send(call: ProviderCall, stream: boolean): Promise<Response> {
    return post(this.name, `${this.#baseUrl}/api/chat`, {}, body(call.model, call.request, stream), AbortSignal.any([call.signal, AbortSignal.timeout(this.#timeoutMs)]));
  }

  async complete(call: ProviderCall): Promise<ChatResult> {
    const data = await readJson(this.name, await this.#send(call, false));
    const message = data.message as { content?: unknown } | undefined;
    const text = typeof message?.content === "string" ? message.content : "";
    return { text, finishReason: finish(data.done_reason), usage: usage(data, call.request, text) };
  }

  async *stream(call: ProviderCall): AsyncGenerator<StreamEvent> {
    const res = await this.#send(call, true);
    let text = "";
    for await (const line of ndjson(this.name, res)) {
      if (line.error !== undefined) throw new ProviderError(`${this.name} reported an error during the stream`, { retryable: false });
      const content = (line.message as { content?: unknown } | undefined)?.content;
      if (typeof content === "string" && content !== "") {
        text += content;
        yield { type: "text", text: content };
      }
      if (line.done === true) {
        yield { type: "done", finishReason: finish(line.done_reason), usage: usage(line, call.request, text) };
        return;
      }
    }
    throw new ProviderError(`${this.name} ended the stream early`, { retryable: false });
  }
}

function body(model: string, r: ChatRequest, stream: boolean) {
  const options: Record<string, unknown> = {};
  if (r.maxTokens !== undefined) options.num_predict = r.maxTokens;
  if (r.temperature !== undefined) options.temperature = r.temperature;
  if (r.topP !== undefined) options.top_p = r.topP;
  if (r.stop) options.stop = r.stop;
  return {
    model,
    stream,
    // Thinking models would otherwise spend the token budget on hidden reasoning.
    think: false,
    messages: r.messages.map((m) => ({ role: m.role, content: m.content })),
    ...(Object.keys(options).length > 0 ? { options } : {}),
  };
}

const finish = (reason: unknown): FinishReason => (reason === "length" ? "length" : "stop");

function usage(data: Record<string, unknown>, request: ChatRequest, output: string): Usage {
  const input = num(data.prompt_eval_count);
  const out = num(data.eval_count);
  if (input !== undefined && out !== undefined) return { inputTokens: input, outputTokens: out, estimated: false };
  return {
    inputTokens: input ?? estimateTokens(request.messages.map((m) => m.content).join("\n")),
    outputTokens: out ?? estimateTokens(output),
    estimated: true,
  };
}

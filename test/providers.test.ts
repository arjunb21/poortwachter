import { afterEach, describe, expect, it } from "vitest";
import { createProvider } from "../src/providers/index.ts";
import { ProviderError, type Provider } from "../src/providers/types.ts";
import type { ChatRequest, StreamEvent } from "../src/types.ts";
import { json, startUpstream, writeSlowly, type Upstream } from "./helpers/upstream.ts";

const request: ChatRequest = {
  model: "assistant",
  stream: false,
  maxTokens: 50,
  temperature: 0.3,
  topP: 0.9,
  stop: ["END"],
  messages: [
    { role: "system", content: "Wees kort." },
    { role: "user", content: "Hoi [PERSOON_1]" },
  ],
};

let upstream: Upstream | undefined;
afterEach(async () => {
  await upstream?.close();
  upstream = undefined;
  delete process.env.TEST_OPENAI_KEY;
  delete process.env.TEST_ANTHROPIC_KEY;
});

async function collect(it: AsyncIterable<StreamEvent>): Promise<StreamEvent[]> {
  const out: StreamEvent[] = [];
  for await (const e of it) out.push(e);
  return out;
}

const call = (p: Provider, stream = false) => ({ model: "real-model", request: { ...request, stream }, signal: AbortSignal.timeout(5000) });

describe("Ollama provider", () => {
  const make = (url: string) => createProvider("local", { type: "ollama", baseUrl: url, timeoutMs: 5000 });

  it("sends the native /api/chat request with thinking off", async () => {
    upstream = await startUpstream((_r, res) =>
      json(res, 200, { message: { role: "assistant", content: "Hallo!" }, done: true, done_reason: "stop", prompt_eval_count: 11, eval_count: 3 }),
    );
    const p = make(upstream.url);
    const result = await p.complete(call(p));
    expect(result).toEqual({ text: "Hallo!", finishReason: "stop", usage: { inputTokens: 11, outputTokens: 3, estimated: false } });
    const sent = upstream.requests[0]!;
    expect(sent.path).toBe("/api/chat");
    expect(JSON.parse(sent.body)).toEqual({
      model: "real-model",
      stream: false,
      think: false,
      messages: request.messages,
      options: { num_predict: 50, temperature: 0.3, top_p: 0.9, stop: ["END"] },
    });
  });

  it("streams NDJSON lines, including lines split across network packets", async () => {
    const lines = [
      { message: { content: "Hal" }, done: false },
      { message: { content: "lo [PERS" }, done: false },
      { message: { content: "OON_1]" }, done: false },
      { message: { content: "" }, done: true, done_reason: "length", prompt_eval_count: 9, eval_count: 4 },
    ].map((l) => JSON.stringify(l) + "\n");
    const raw = lines.join("");
    upstream = await startUpstream((_r, res) => writeSlowly(res, "application/x-ndjson", [raw.slice(0, 20), raw.slice(20, 33), raw.slice(33)]));
    const p = make(upstream.url);
    const events = await collect(p.stream(call(p, true)));
    expect(events.filter((e) => e.type === "text").map((e) => (e as { text: string }).text).join("")).toBe("Hallo [PERSOON_1]");
    expect(events.at(-1)).toEqual({ type: "done", finishReason: "length", usage: { inputTokens: 9, outputTokens: 4, estimated: false } });
  });

  it("reports a missing model as a provider error that allows failover", async () => {
    upstream = await startUpstream((_r, res) => json(res, 404, { error: "model 'real-model' not found" }));
    const p = make(upstream.url);
    const err = await p.complete(call(p)).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect((err as ProviderError).retryable).toBe(true);
    expect((err as ProviderError).message).not.toContain("real-model");
  });

  it("reports an unreachable server as a provider error that allows failover", async () => {
    const p = make("http://127.0.0.1:9");
    const err = await p.complete(call(p)).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect((err as ProviderError).retryable).toBe(true);
  });

  it("turns an error line in the middle of a stream into a provider error", async () => {
    upstream = await startUpstream((_r, res) =>
      writeSlowly(res, "application/x-ndjson", [JSON.stringify({ message: { content: "Hoi" }, done: false }) + "\n", JSON.stringify({ error: "boom" }) + "\n"]),
    );
    const p = make(upstream.url);
    await expect(collect(p.stream(call(p, true)))).rejects.toBeInstanceOf(ProviderError);
  });
});

describe("OpenAI provider", () => {
  const make = (url: string) => createProvider("openai", { type: "openai", baseUrl: `${url}/v1`, apiKeyEnv: "TEST_OPENAI_KEY", timeoutMs: 5000 });

  it("sends a chat completion with the key from the environment", async () => {
    process.env.TEST_OPENAI_KEY = "sk-test-from-env";
    upstream = await startUpstream((_r, res) =>
      json(res, 200, {
        id: "x",
        object: "chat.completion",
        choices: [{ index: 0, message: { role: "assistant", content: "Hallo!" }, finish_reason: "length" }],
        usage: { prompt_tokens: 20, completion_tokens: 2, total_tokens: 22 },
      }),
    );
    const p = make(upstream.url);
    expect(await p.complete(call(p))).toEqual({ text: "Hallo!", finishReason: "length", usage: { inputTokens: 20, outputTokens: 2, estimated: false } });
    const sent = upstream.requests[0]!;
    expect(sent.path).toBe("/v1/chat/completions");
    expect(sent.headers.authorization).toBe("Bearer sk-test-from-env");
    expect(JSON.parse(sent.body)).toEqual({
      model: "real-model",
      messages: request.messages,
      stream: false,
      max_completion_tokens: 50,
      temperature: 0.3,
      top_p: 0.9,
      stop: ["END"],
    });
  });

  it("streams SSE chunks and reads the usage chunk", async () => {
    process.env.TEST_OPENAI_KEY = "sk-test";
    const chunks = [
      { choices: [{ index: 0, delta: { role: "assistant", content: "" }, finish_reason: null }] },
      { choices: [{ index: 0, delta: { content: "Hal" }, finish_reason: null }] },
      { choices: [{ index: 0, delta: { content: "lo" }, finish_reason: null }] },
      { choices: [{ index: 0, delta: {}, finish_reason: "stop" }] },
      { choices: [], usage: { prompt_tokens: 7, completion_tokens: 2, total_tokens: 9 } },
    ];
    const raw = chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n";
    upstream = await startUpstream((_r, res) => writeSlowly(res, "text/event-stream", [raw.slice(0, 50), raw.slice(50, 51), raw.slice(51)]));
    const p = make(upstream.url);
    const events = await collect(p.stream(call(p, true)));
    expect(events.filter((e) => e.type === "text").map((e) => (e as { text: string }).text).join("")).toBe("Hallo");
    expect(events.at(-1)).toEqual({ type: "done", finishReason: "stop", usage: { inputTokens: 7, outputTokens: 2, estimated: false } });
    expect(JSON.parse(upstream.requests[0]!.body)).toMatchObject({ stream: true, stream_options: { include_usage: true } });
  });

  it("fails over (retryable) when the API key is missing, without calling the provider", async () => {
    upstream = await startUpstream((_r, res) => json(res, 200, {}));
    const p = make(upstream.url);
    const err = await p.complete(call(p)).catch((e: unknown) => e);
    expect((err as ProviderError).retryable).toBe(true);
    expect(upstream.requests).toHaveLength(0);
  });

  it.each([
    [400, false],
    [401, true],
    [429, true],
    [500, true],
    [503, true],
  ])("maps HTTP %i to retryable=%s", async (status, retryable) => {
    process.env.TEST_OPENAI_KEY = "sk-test";
    upstream = await startUpstream((_r, res) => json(res, status, { error: { message: "nope", type: "x", param: null, code: null } }));
    const p = make(upstream.url);
    const err = await p.complete(call(p)).catch((e: unknown) => e);
    expect((err as ProviderError).retryable).toBe(retryable);
    expect((err as ProviderError).status).toBe(status);
  });
});

describe("Anthropic provider", () => {
  const make = (url: string) => createProvider("anthropic", { type: "anthropic", baseUrl: url, apiKeyEnv: "TEST_ANTHROPIC_KEY", timeoutMs: 5000 });

  it("sends a Messages request with a top-level system prompt and the current API version", async () => {
    process.env.TEST_ANTHROPIC_KEY = "sk-ant-test";
    upstream = await startUpstream((_r, res) =>
      json(res, 200, {
        id: "msg_1",
        type: "message",
        role: "assistant",
        content: [{ type: "text", text: "Hal" }, { type: "text", text: "lo!" }],
        stop_reason: "end_turn",
        usage: { input_tokens: 15, output_tokens: 4 },
      }),
    );
    const p = make(upstream.url);
    expect(await p.complete(call(p))).toEqual({ text: "Hallo!", finishReason: "stop", usage: { inputTokens: 15, outputTokens: 4, estimated: false } });
    const sent = upstream.requests[0]!;
    expect(sent.path).toBe("/v1/messages");
    expect(sent.headers.authorization).toBe("Bearer sk-ant-test");
    expect(sent.headers["anthropic-version"]).toBe("2026-10-21");
    // 2026-10-21 removed temperature and top_p: sending them would be a 400.
    expect(JSON.parse(sent.body)).toEqual({
      model: "real-model",
      max_tokens: 50,
      system: "Wees kort.",
      messages: [{ role: "user", content: "Hoi [PERSOON_1]" }],
      stop_sequences: ["END"],
      stream: false,
    });
  });

  it("streams SSE events and adds up usage", async () => {
    process.env.TEST_ANTHROPIC_KEY = "sk-ant-test";
    const ev = (type: string, data: Record<string, unknown>) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
    const raw =
      ev("message_start", { message: { id: "m", usage: { input_tokens: 25, output_tokens: 1 } } }) +
      ev("content_block_start", { index: 0, content_block: { type: "text", text: "" } }) +
      ev("ping", {}) +
      ev("content_block_delta", { index: 0, delta: { type: "text_delta", text: "Hal" } }) +
      ev("content_block_delta", { index: 0, delta: { type: "text_delta", text: "lo" } }) +
      ev("content_block_stop", { index: 0 }) +
      ev("message_delta", { delta: { stop_reason: "max_tokens" }, usage: { output_tokens: 15 } }) +
      ev("message_stop", {});
    upstream = await startUpstream((_r, res) => writeSlowly(res, "text/event-stream", [raw.slice(0, 77), raw.slice(77, 200), raw.slice(200)]));
    const p = make(upstream.url);
    const events = await collect(p.stream(call(p, true)));
    expect(events.filter((e) => e.type === "text").map((e) => (e as { text: string }).text).join("")).toBe("Hallo");
    expect(events.at(-1)).toEqual({ type: "done", finishReason: "length", usage: { inputTokens: 25, outputTokens: 15, estimated: false } });
  });

  it("turns a mid-stream error event into a provider error", async () => {
    process.env.TEST_ANTHROPIC_KEY = "sk-ant-test";
    const raw = `event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":1}}}\n\nevent: error\ndata: {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}\n\n`;
    upstream = await startUpstream((_r, res) => writeSlowly(res, "text/event-stream", [raw]));
    const p = make(upstream.url);
    await expect(collect(p.stream(call(p, true)))).rejects.toBeInstanceOf(ProviderError);
  });
});

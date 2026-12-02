import { describe, expect, it } from "vitest";
import { GatewayError } from "../src/errors.ts";
import * as anthropic from "../src/formats/anthropic.ts";
import * as openai from "../src/formats/openai.ts";

const usage = { inputTokens: 12, outputTokens: 5, estimated: false };

describe("OpenAI format", () => {
  it("parses a chat request into the internal shape", () => {
    const req = openai.parseRequest({
      model: "assistant",
      messages: [
        { role: "developer", content: "Wees kort." },
        { role: "system", content: [{ type: "text", text: "Antwoord in het Nederlands." }] },
        { role: "user", content: [{ type: "text", text: "Hoi" }, { type: "text", text: " daar" }] },
        { role: "assistant", content: "Hallo!" },
        { role: "user", content: "Hoe gaat het?" },
      ],
      max_completion_tokens: 100,
      temperature: 0.2,
      top_p: 0.9,
      stop: "\n\n",
      stream: true,
      stream_options: { include_usage: true },
      user: "ignored",
    });
    expect(req.chat).toEqual({
      model: "assistant",
      messages: [
        { role: "system", content: "Wees kort." },
        { role: "system", content: "Antwoord in het Nederlands." },
        { role: "user", content: "Hoi daar" },
        { role: "assistant", content: "Hallo!" },
        { role: "user", content: "Hoe gaat het?" },
      ],
      maxTokens: 100,
      temperature: 0.2,
      topP: 0.9,
      stop: ["\n\n"],
      stream: true,
    });
    expect(req.includeUsage).toBe(true);
  });

  it("accepts the deprecated max_tokens", () => {
    expect(openai.parseRequest({ model: "m", messages: [{ role: "user", content: "x" }], max_tokens: 7 }).chat.maxTokens).toBe(7);
  });

  it.each([
    ["tools", { tools: [{ type: "function", function: { name: "f" } }] }],
    ["an image part", { messages: [{ role: "user", content: [{ type: "image_url", image_url: { url: "data:..." } }] }] }],
    ["a tool message", { messages: [{ role: "tool", content: "x", tool_call_id: "1" }] }],
    ["n > 1", { n: 2 }],
    ["no messages", { messages: [] }],
    ["a missing model", { model: undefined }],
  ])("refuses %s with a 400", (_name, patch) => {
    const body = { model: "m", messages: [{ role: "user", content: "x" }], ...patch };
    expect(() => openai.parseRequest(body)).toThrow(GatewayError);
    try {
      openai.parseRequest(body);
    } catch (e) {
      expect((e as GatewayError).status).toBe(400);
    }
  });

  it("never echoes request content in a parse error", () => {
    try {
      openai.parseRequest({ model: "m", messages: [{ role: "wizard", content: "Sanne de Vries 111222333" }] });
      expect.unreachable();
    } catch (e) {
      expect(String((e as Error).message)).not.toContain("Sanne");
      expect(String((e as Error).message)).not.toContain("wizard");
    }
  });

  it("renders a completion", () => {
    const out = openai.renderCompletion({ id: "chatcmpl-1", created: 1700000000, model: "assistant" }, { text: "Hoi", finishReason: "stop", usage });
    expect(out).toMatchObject({
      id: "chatcmpl-1",
      object: "chat.completion",
      created: 1700000000,
      model: "assistant",
      choices: [{ index: 0, message: { role: "assistant", content: "Hoi" }, finish_reason: "stop" }],
      usage: { prompt_tokens: 12, completion_tokens: 5, total_tokens: 17 },
    });
  });

  it("renders stream chunks with a usage chunk and [DONE]", () => {
    const s = new openai.StreamWriter({ id: "chatcmpl-1", created: 1, model: "assistant" }, true);
    const text = s.start() + s.text("Ho") + s.text("i") + s.finish("length", usage);
    const events = text.split("\n\n").filter(Boolean);
    expect(events.at(-1)).toBe("data: [DONE]");
    const chunks = events.slice(0, -1).map((e) => JSON.parse(e.replace(/^data: /, "")) as Record<string, unknown>);
    expect(chunks[0]).toMatchObject({ object: "chat.completion.chunk", choices: [{ delta: { role: "assistant", content: "" } }] });
    expect(chunks[1]).toMatchObject({ choices: [{ delta: { content: "Ho" }, finish_reason: null }] });
    expect(chunks[3]).toMatchObject({ choices: [{ delta: {}, finish_reason: "length" }] });
    expect(chunks[4]).toMatchObject({ choices: [], usage: { prompt_tokens: 12, completion_tokens: 5, total_tokens: 17 } });
  });

  it("renders an error in OpenAI's shape", () => {
    expect(openai.renderError(new GatewayError(402, "budget_exceeded", "Monthly budget used up."))).toEqual({
      error: { message: "Monthly budget used up.", type: "budget_exceeded", param: null, code: "budget_exceeded" },
    });
  });
});

describe("Anthropic format", () => {
  it("parses a messages request into the internal shape", () => {
    const req = anthropic.parseRequest({
      model: "assistant",
      max_tokens: 64,
      system: [{ type: "text", text: "Wees kort." }],
      messages: [
        { role: "user", content: "Hoi" },
        { role: "assistant", content: [{ type: "text", text: "Hallo!" }] },
        { role: "user", content: [{ type: "text", text: "Hoe" }, { type: "text", text: " gaat het?" }] },
      ],
      stop_sequences: ["END"],
      stream: false,
      metadata: { user_id: "abc" },
    });
    expect(req.chat).toEqual({
      model: "assistant",
      messages: [
        { role: "system", content: "Wees kort." },
        { role: "user", content: "Hoi" },
        { role: "assistant", content: "Hallo!" },
        { role: "user", content: "Hoe gaat het?" },
      ],
      maxTokens: 64,
      stop: ["END"],
      stream: false,
    });
  });

  it.each([
    ["a missing max_tokens", { max_tokens: undefined }],
    ["tools", { tools: [{ name: "f", input_schema: {} }] }],
    ["an image block", { messages: [{ role: "user", content: [{ type: "image", source: {} }] }] }],
    ["a system role inside messages", { messages: [{ role: "system", content: "x" }] }],
  ])("refuses %s with a 400", (_name, patch) => {
    const body = { model: "m", max_tokens: 10, messages: [{ role: "user", content: "x" }], ...patch };
    expect(() => anthropic.parseRequest(body)).toThrow(GatewayError);
  });

  it("renders a message", () => {
    expect(anthropic.renderMessage({ id: "msg_1", model: "assistant" }, { text: "Hoi", finishReason: "length", usage })).toMatchObject({
      id: "msg_1",
      type: "message",
      role: "assistant",
      model: "assistant",
      content: [{ type: "text", text: "Hoi" }],
      stop_reason: "max_tokens",
      stop_sequence: null,
      usage: { input_tokens: 12, output_tokens: 5 },
    });
  });

  it("renders the full stream event sequence", () => {
    const s = new anthropic.StreamWriter({ id: "msg_1", model: "assistant" });
    const raw = s.start(12) + s.text("Ho") + s.text("i") + s.finish("stop", usage);
    const events = raw
      .split("\n\n")
      .filter(Boolean)
      .map((block) => {
        const [ev, data] = block.split("\n");
        return { event: ev!.replace("event: ", ""), data: JSON.parse(data!.replace("data: ", "")) as Record<string, unknown> };
      });
    expect(events.map((e) => e.event)).toEqual([
      "message_start",
      "content_block_start",
      "content_block_delta",
      "content_block_delta",
      "content_block_stop",
      "message_delta",
      "message_stop",
    ]);
    for (const e of events) expect(e.data.type).toBe(e.event);
    expect(events[0]!.data).toMatchObject({ message: { id: "msg_1", usage: { input_tokens: 12 } } });
    expect(events[2]!.data).toMatchObject({ index: 0, delta: { type: "text_delta", text: "Ho" } });
    expect(events[5]!.data).toMatchObject({ delta: { stop_reason: "end_turn" }, usage: { output_tokens: 5 } });
  });

  it("renders an error in Anthropic's shape", () => {
    expect(anthropic.renderError(new GatewayError(402, "budget_exceeded", "Monthly budget used up."))).toEqual({
      type: "error",
      error: { type: "billing_error", message: "Monthly budget used up." },
    });
    expect(anthropic.renderError(new GatewayError(429, "rate_limited", "Slow down.")).error.type).toBe("rate_limit_error");
  });
});

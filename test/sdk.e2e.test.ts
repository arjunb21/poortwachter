/**
 * The official SDKs work against Poortwachter with one changed line (the base
 * URL), including streaming. The provider behind the gateway is a fake that
 * records what it receives, so the same test also checks that no planted
 * personal data reaches it through the SDKs.
 */
import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startEchoUpstream } from "./helpers/echo-upstream.ts";
import { USER_TEXT, findLeaks } from "./helpers/fixtures.ts";
import { TEST_KEY, configFor, startGateway } from "./helpers/gateway.ts";
import type { Upstream } from "./helpers/upstream.ts";

let upstream: Upstream;
let gw: Awaited<ReturnType<typeof startGateway>>;

beforeAll(async () => {
  upstream = await startEchoUpstream("ollama");
  gw = await startGateway(configFor([{ type: "ollama", url: upstream.url }]));
});
afterAll(async () => {
  await gw.close();
  await upstream.close();
});

describe("OpenAI SDK", () => {
  const client = () => new OpenAI({ baseURL: `${gw.url}/v1`, apiKey: TEST_KEY, maxRetries: 0 });

  it("creates a chat completion", async () => {
    const res = await client().chat.completions.create({ model: "assistant", messages: [{ role: "user", content: USER_TEXT }] });
    expect(res.choices[0]!.message.content).toBe(`Ontvangen: ${USER_TEXT}`);
    expect(res.usage?.total_tokens).toBe(70);
  });

  it("streams a chat completion, with usage", async () => {
    const stream = await client().chat.completions.create({
      model: "assistant",
      stream: true,
      stream_options: { include_usage: true },
      messages: [{ role: "user", content: USER_TEXT }],
    });
    let text = "";
    let total = 0;
    for await (const chunk of stream) {
      text += chunk.choices[0]?.delta.content ?? "";
      if (chunk.usage) total = chunk.usage.total_tokens;
    }
    expect(text).toBe(`Ontvangen: ${USER_TEXT}`);
    expect(total).toBe(70);
  });

  it("raises a typed error for a wrong key", async () => {
    const bad = new OpenAI({ baseURL: `${gw.url}/v1`, apiKey: "wrong", maxRetries: 0 });
    await expect(bad.chat.completions.create({ model: "assistant", messages: [{ role: "user", content: "x" }] })).rejects.toBeInstanceOf(OpenAI.AuthenticationError);
  });

  it("lists models", async () => {
    const models = await client().models.list();
    expect(models.data.map((m) => m.id)).toEqual(["assistant"]);
  });
});

describe("Anthropic SDK", () => {
  const client = () => new Anthropic({ baseURL: gw.url, apiKey: TEST_KEY, maxRetries: 0 });

  it("creates a message", async () => {
    const msg = await client().messages.create({ model: "assistant", max_tokens: 200, messages: [{ role: "user", content: USER_TEXT }] });
    const block = msg.content[0];
    expect(block?.type === "text" ? block.text : "").toBe(`Ontvangen: ${USER_TEXT}`);
    expect(msg.usage.output_tokens).toBe(30);
  });

  it("streams a message", async () => {
    const stream = client().messages.stream({ model: "assistant", max_tokens: 200, messages: [{ role: "user", content: USER_TEXT }] });
    let text = "";
    stream.on("text", (t) => (text += t));
    const final = await stream.finalMessage();
    expect(text).toBe(`Ontvangen: ${USER_TEXT}`);
    expect(final.stop_reason).toBe("end_turn");
    expect(final.usage.output_tokens).toBe(30);
  });

  it("raises a typed error for a wrong key", async () => {
    const bad = new Anthropic({ baseURL: gw.url, apiKey: "wrong", maxRetries: 0 });
    await expect(bad.messages.create({ model: "assistant", max_tokens: 10, messages: [{ role: "user", content: "x" }] })).rejects.toBeInstanceOf(Anthropic.AuthenticationError);
  });
});

describe("through the SDKs", () => {
  it("no planted personal data reached the provider", () => {
    expect(upstream.requests.length).toBeGreaterThanOrEqual(4);
    expect(findLeaks(upstream.requests.map((r) => r.body).join("\n"))).toEqual([]);
  });
});

/**
 * End to end with a real local model: app -> Poortwachter -> recording proxy -> Ollama.
 * Skipped automatically when Ollama or the test model is not available (e.g. in CI).
 */
import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { USER_TEXT, findLeaks } from "./helpers/fixtures.ts";
import { TEST_KEY, startGateway } from "./helpers/gateway.ts";
import { OLLAMA_MODEL, OLLAMA_URL, ollamaAvailable, startRecordingProxy, type RecordingProxy } from "./helpers/recording-proxy.ts";
import { parseConfig } from "../src/config.ts";

const available = await ollamaAvailable();

describe.runIf(available)(`live: Ollama ${OLLAMA_MODEL}`, () => {
  let proxy: RecordingProxy;
  let gw: Awaited<ReturnType<typeof startGateway>>;

  beforeAll(async () => {
    proxy = await startRecordingProxy(OLLAMA_URL);
    gw = await startGateway(
      parseConfig({
        providers: { local: { type: "ollama", base_url: proxy.url, timeout_ms: 120_000 } },
        models: [{ name: "assistant", routes: [{ provider: "local", model: OLLAMA_MODEL }] }],
        prices: { models: [{ provider: "local", model: OLLAMA_MODEL, input_per_million: 0, output_per_million: 0 }] },
        clients: [{ id: "acme", name: "Acme", budget: { monthly: 10 }, projects: [{ id: "bot", name: "Bot" }] }],
      }),
    );
  }, 120_000);
  afterAll(async () => {
    await gw?.close();
    await proxy?.close();
  });

  const prompt = `Vat dit bericht samen in één zin en noem de persoon bij naam:\n\n${USER_TEXT}`;

  it("answers through the OpenAI SDK, with real token counts", async () => {
    const client = new OpenAI({ baseURL: `${gw.url}/v1`, apiKey: TEST_KEY, maxRetries: 0 });
    const res = await client.chat.completions.create({ model: "assistant", max_completion_tokens: 60, temperature: 0, messages: [{ role: "user", content: prompt }] });
    expect(res.choices[0]!.message.content?.length).toBeGreaterThan(0);
    expect(res.usage!.prompt_tokens).toBeGreaterThan(20);
    expect(res.usage!.completion_tokens).toBeGreaterThan(0);
  }, 120_000);

  it("streams through the Anthropic SDK", async () => {
    const client = new Anthropic({ baseURL: gw.url, apiKey: TEST_KEY, maxRetries: 0 });
    const stream = client.messages.stream({ model: "assistant", max_tokens: 60, messages: [{ role: "user", content: prompt }] });
    let chunks = 0;
    stream.on("text", () => chunks++);
    const final = await stream.finalMessage();
    expect(chunks).toBeGreaterThan(1);
    expect(final.content[0]?.type).toBe("text");
  }, 120_000);

  it("restores placeholders the real model repeats", async () => {
    const client = new OpenAI({ baseURL: `${gw.url}/v1`, apiKey: TEST_KEY, maxRetries: 0 });
    const res = await client.chat.completions.create({
      model: "assistant",
      temperature: 0,
      max_completion_tokens: 40,
      messages: [{ role: "user", content: "Herhaal exact, zonder iets toe te voegen: Hallo Sanne de Vries" }],
    });
    const text = res.choices[0]!.message.content ?? "";
    // The model saw only [PERSOON_1]; if it repeats it, the app sees the name again.
    expect(text).not.toContain("[PERSOON_1]");
    expect(text).toContain("Sanne de Vries");
  }, 120_000);

  it("sent Ollama no planted personal data", () => {
    expect(proxy.bodies.length).toBe(3);
    expect(findLeaks(proxy.bodies.join("\n"))).toEqual([]);
    expect(proxy.bodies.join("\n")).toContain("[PERSOON_1]");
  });
});

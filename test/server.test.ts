import { afterEach, describe, expect, it } from "vitest";
import { GatewayError } from "../src/errors.ts";
import { startEchoUpstream } from "./helpers/echo-upstream.ts";
import { bodyFor, replyText, send } from "./helpers/client.ts";
import { PLANTED_VALUES, SYSTEM_TEXT, USER_TEXT, findLeaks } from "./helpers/fixtures.ts";
import { MemoryHooks, TEST_KEY, configFor, startGateway } from "./helpers/gateway.ts";
import { json, startUpstream } from "./helpers/upstream.ts";

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

async function setup(overrides: Record<string, unknown> = {}, hooks = new MemoryHooks()) {
  const upstream = await startEchoUpstream("ollama");
  cleanups.push(() => upstream.close());
  const gw = await startGateway(configFor([{ type: "ollama", url: upstream.url }], overrides), hooks);
  cleanups.push(() => gw.close());
  return { upstream, gw, hooks };
}

const post = (url: string, path: string, body: string, headers: Record<string, string> = {}) =>
  fetch(url + path, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${TEST_KEY}`, ...headers }, body });

describe("server", () => {
  it("answers /healthz without a key", async () => {
    const { gw } = await setup();
    expect(await (await fetch(`${gw.url}/healthz`)).json()).toEqual({ status: "ok" });
  });

  it("lists the configured model names on /v1/models", async () => {
    const { gw } = await setup();
    const res = await fetch(`${gw.url}/v1/models`, { headers: { authorization: `Bearer ${TEST_KEY}` } });
    expect(((await res.json()) as { data: { id: string }[] }).data.map((m) => m.id)).toEqual(["assistant"]);
  });

  it("refuses a missing or wrong key with 401 in each format, without calling the provider", async () => {
    const { gw, upstream } = await setup();
    const a = await send(gw.url, "openai", bodyFor("openai", "s", "u", false), "wrong");
    expect(a.status).toBe(401);
    expect(((await a.json()) as { error: { code: string } }).error.code).toBe("invalid_api_key");
    const b = await send(gw.url, "anthropic", bodyFor("anthropic", "s", "u", false), "wrong");
    expect(b.status).toBe(401);
    expect(await b.json()).toEqual({ type: "error", error: { type: "authentication_error", message: "Invalid or missing API key." } });
    expect(upstream.requests).toHaveLength(0);
  });

  it("accepts the key as x-api-key (older Anthropic SDKs) and as a Bearer token (current ones)", async () => {
    const { gw } = await setup();
    const body = JSON.stringify(bodyFor("anthropic", "s", "hoi", false));
    expect((await fetch(`${gw.url}/v1/messages`, { method: "POST", headers: { "content-type": "application/json", "x-api-key": TEST_KEY }, body })).status).toBe(200);
    expect((await post(gw.url, "/v1/messages", body)).status).toBe(200);
  });

  it("refuses a body over the size limit with 413", async () => {
    const { gw, upstream } = await setup({ server: { body_limit_kb: 1 } });
    const res = await post(gw.url, "/v1/chat/completions", JSON.stringify(bodyFor("openai", "s", "x".repeat(4000), false)));
    expect(res.status).toBe(413);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("request_too_large");
    expect(upstream.requests).toHaveLength(0);
  });

  it("rate-limits per key with 429 and Retry-After", async () => {
    const { gw } = await setup({ rate_limit: { requests_per_minute: 2 } });
    const body = JSON.stringify(bodyFor("openai", "s", "hoi", false));
    expect((await post(gw.url, "/v1/chat/completions", body)).status).toBe(200);
    expect((await post(gw.url, "/v1/chat/completions", body)).status).toBe(200);
    const third = await post(gw.url, "/v1/chat/completions", body);
    expect(third.status).toBe(429);
    expect(Number(third.headers.get("retry-after"))).toBeGreaterThan(0);
  });

  it("never echoes personal data in an error, even for broken JSON", async () => {
    const { gw } = await setup();
    const broken = `{"model":"assistant","messages":[{"role":"user","content":"${USER_TEXT}"}`;
    const res = await post(gw.url, "/v1/chat/completions", broken);
    expect(res.status).toBe(400);
    const text = await res.text();
    expect(findLeaks(text)).toEqual([]);
    expect(JSON.parse(text)).toEqual({ error: { message: "The request body is not valid JSON.", type: "invalid_request", param: null, code: "invalid_request" } });
  });

  it("answers 404 for an unknown model without naming it, and does not call the provider", async () => {
    const { gw, upstream } = await setup();
    const res = await send(gw.url, "openai", { ...bodyFor("openai", "s", "u", false), model: "Sanne de Vries" });
    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain("Sanne");
    expect(upstream.requests).toHaveLength(0);
  });

  it("refuses with 402 and x-should-retry: false when the budget is used up", async () => {
    const hooks = new MemoryHooks();
    hooks.budgetError = new GatewayError(402, "budget_exceeded", "The monthly budget for this client is used up.");
    const { gw, upstream } = await setup({}, hooks);
    const res = await send(gw.url, "anthropic", bodyFor("anthropic", "s", "u", false));
    expect(res.status).toBe(402);
    expect(res.headers.get("x-should-retry")).toBe("false");
    expect(((await res.json()) as { error: { type: string } }).error.type).toBe("billing_error");
    expect(upstream.requests).toHaveLength(0);
  });

  it("passes a budget warning to the app as a header", async () => {
    const hooks = new MemoryHooks();
    hooks.warning = "85% of the monthly budget used";
    const { gw } = await setup({}, hooks);
    const res = await send(gw.url, "openai", bodyFor("openai", "s", "hoi", false));
    expect(res.headers.get("x-poortwachter-budget-warning")).toBe("85% of the monthly budget used");
  });

  it("reports how many items of each type were removed in a header", async () => {
    const { gw } = await setup();
    const res = await send(gw.url, "openai", bodyFor("openai", SYSTEM_TEXT, USER_TEXT, false));
    expect(res.headers.get("x-poortwachter-redactions")).toMatch(/PERSOON=\d+.*BSN=2/);
  });

  it("records the request with redacted content only", async () => {
    const { gw, hooks } = await setup();
    await (await send(gw.url, "openai", bodyFor("openai", SYSTEM_TEXT, USER_TEXT, true))).text();
    await new Promise((r) => setTimeout(r, 20));
    const rec = hooks.records[0]!;
    expect(rec).toMatchObject({ endpoint: "openai", stream: true, httpStatus: 200, route: { provider: "up1", model: "upstream-model" } });
    expect(rec.usage).toEqual({ inputTokens: 40, outputTokens: 30, estimated: false });
    expect(rec.piiCounts.BSN).toBe(2);
    expect(findLeaks(JSON.stringify(rec))).toEqual([]);
    expect(rec.redactedResponse).toContain("[PERSOON_1]");
  });

  it("writes no personal data and no IP addresses to the server log", async () => {
    const { gw } = await setup();
    for (const stream of [false, true]) {
      await (await send(gw.url, "openai", bodyFor("openai", SYSTEM_TEXT, USER_TEXT, stream))).text();
      await (await send(gw.url, "anthropic", bodyFor("anthropic", SYSTEM_TEXT, USER_TEXT, stream))).text();
    }
    await post(gw.url, "/v1/chat/completions", `{"broken": "${USER_TEXT}`);
    const logs = gw.logs();
    expect(logs.length).toBeGreaterThan(0);
    expect(findLeaks(logs, PLANTED_VALUES)).toEqual([]);
    // The startup line names the gateway's own address; request lines must not hold the client's.
    const requestLines = logs.split("\n").filter((l) => l !== "" && !l.includes("Server listening"));
    expect(requestLines.length).toBeGreaterThan(5);
    expect(requestLines.join("\n")).not.toContain("127.0.0.1");
    expect(logs).not.toContain("remoteAddress");
    expect(logs).not.toContain(TEST_KEY);
  });

  it("tells the app in its own stream format when the provider breaks mid-stream", async () => {
    const upstream = await startUpstream((_r, res) => {
      res.writeHead(200, { "content-type": "application/x-ndjson" });
      res.write(JSON.stringify({ message: { content: "Hallo " }, done: false }) + "\n");
      res.end(JSON.stringify({ error: "model crashed" }) + "\n");
    });
    cleanups.push(() => upstream.close());
    const gw = await startGateway(configFor([{ type: "ollama", url: upstream.url }]));
    cleanups.push(() => gw.close());
    const { text, raw } = await replyText("anthropic", await send(gw.url, "anthropic", bodyFor("anthropic", "s", "u", true)));
    expect(text).toBe("Hallo ");
    expect(raw).toContain("event: error");
    expect(raw).not.toContain("model crashed");
  });

  it("returns 502 with a fixed message when the only provider is down", async () => {
    const gw = await startGateway(configFor([{ type: "ollama", url: "http://127.0.0.1:9" }]));
    cleanups.push(() => gw.close());
    const res = await send(gw.url, "openai", bodyFor("openai", "s", "u", false));
    expect(res.status).toBe(502);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("providers_unavailable");
  });

  it("refuses unsupported features clearly (tools)", async () => {
    const { gw, upstream } = await setup();
    const res = await send(gw.url, "openai", { ...bodyFor("openai", "s", "u", false), tools: [{ type: "function", function: { name: "f" } }] });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("unsupported_feature");
    expect(upstream.requests).toHaveLength(0);
  });

  it("answers unknown paths with 404 in JSON", async () => {
    const { gw } = await setup();
    expect((await fetch(`${gw.url}/v1/embeddings`, { method: "POST" })).status).toBe(404);
  });

  it("uses the upstream's JSON helper (sanity check of the fake)", async () => {
    const u = await startUpstream((_r, res) => json(res, 200, { ok: true }));
    cleanups.push(() => u.close());
    expect(await (await fetch(u.url)).json()).toEqual({ ok: true });
  });
});

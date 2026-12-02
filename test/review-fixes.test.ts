/** Regression tests for the Phase 1+2 code review findings. */
import { mkdirSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { GatewayError } from "../src/errors.ts";
import * as anthropic from "../src/formats/anthropic.ts";
import * as openai from "../src/formats/openai.ts";
import { RequestRedactor } from "../src/privacy/redactor.ts";
import { Store } from "../src/storage/store.ts";
import { startEchoUpstream } from "./helpers/echo-upstream.ts";
import { bodyFor, send } from "./helpers/client.ts";
import { findLeaks } from "./helpers/fixtures.ts";
import { MemoryHooks, TEST_KEY, configFor, startGateway } from "./helpers/gateway.ts";

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

describe("placeholders already present in the request", () => {
  it("are never issued again for a different value", () => {
    const r = new RequestRedactor({ language: "nl" });
    const { request } = r.redact({
      model: "m",
      stream: false,
      messages: [
        { role: "assistant", content: "Ik heb [PERSOON_1] gebeld en PERSOON\\_2 gemaild." },
        { role: "user", content: "Bel nu Pieter Jansen en Sanne de Vries." },
      ],
    });
    expect(request.messages[1]!.content).toBe("Bel nu [PERSOON_3] en [PERSOON_4].");
    // The literal placeholders the app sent stay as they were in the reply.
    expect(r.restore("[PERSOON_1] en [PERSOON_3]")).toBe("[PERSOON_1] en Pieter Jansen");
  });
});

describe("stream restorer speed", () => {
  it("stays fast with thousands of placeholders", () => {
    const text = Array.from({ length: 5000 }, (_, i) => `user${i}@example.nl`).join(" ");
    const r = new RequestRedactor({ language: "nl" });
    r.redact({ model: "m", stream: true, messages: [{ role: "user", content: text }] });
    const s = r.streamRestorer();
    const t0 = performance.now();
    let out = "";
    for (let i = 0; i < 200; i++) out += s.push("abc [EMAIL_1");
    out += s.push("]") + s.flush();
    const ms = performance.now() - t0;
    expect(out.endsWith("abc user0@example.nl")).toBe(true);
    expect(ms).toBeLessThan(60);
  });
});

describe("server log", () => {
  it("does not log the raw path of unmatched or matched requests", async () => {
    const upstream = await startEchoUpstream("ollama");
    cleanups.push(() => upstream.close());
    const gw = await startGateway(configFor([{ type: "ollama", url: upstream.url }]));
    cleanups.push(() => gw.close());
    await fetch(`${gw.url}/v1/users/Sanne%20de%20Vries/111222333`);
    await fetch(`${gw.url}/healthz/111222333`);
    expect(findLeaks(decodeURIComponent(gw.logs()))).toEqual([]);
    expect(gw.logs()).toContain("(unmatched)");
  });
});

describe("audit write failures", () => {
  class FailingHooks extends MemoryHooks {
    override record(): void {
      throw new Error("disk full");
    }
  }

  it("do not break a successful reply or a stream", async () => {
    const upstream = await startEchoUpstream("ollama");
    cleanups.push(() => upstream.close());
    const gw = await startGateway(configFor([{ type: "ollama", url: upstream.url }]), new FailingHooks());
    cleanups.push(() => gw.close());
    const a = await send(gw.url, "openai", bodyFor("openai", "s", "hoi", false));
    expect(a.status).toBe(200);
    const b = await send(gw.url, "anthropic", bodyFor("anthropic", "s", "hoi", true));
    expect(b.status).toBe(200);
    expect(await b.text()).toContain("message_stop");
    expect(gw.logs()).toContain("audit_write_failed");
    expect(gw.logs()).not.toContain("disk full");
  });

  it("do not replace the original error", async () => {
    const hooks = new FailingHooks();
    hooks.budgetError = new GatewayError(402, "budget_exceeded", "Used up.");
    const upstream = await startEchoUpstream("ollama");
    cleanups.push(() => upstream.close());
    const gw = await startGateway(configFor([{ type: "ollama", url: upstream.url }]), hooks);
    cleanups.push(() => gw.close());
    expect((await send(gw.url, "openai", bodyFor("openai", "s", "hoi", false))).status).toBe(402);
  });
});

describe("small fixes", () => {
  it("maps 415 to a client error type in the Anthropic format", () => {
    expect(anthropic.renderError(new GatewayError(415, "invalid_request", "x")).error.type).toBe("invalid_request_error");
  });

  it("explains a malformed text part as a bad request, not as unsupported media", () => {
    try {
      openai.parseRequest({ model: "m", messages: [{ role: "user", content: [{ type: "text", value: "hi" }] }] });
      expect.unreachable();
    } catch (e) {
      expect((e as GatewayError).code).toBe("invalid_request");
    }
  });

  it("keeps the database, its WAL file and its folder private to the owner", () => {
    const dir = mkdtempSync(join(tmpdir(), "pw-perm-"));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const data = join(dir, "data");
    mkdirSync(data, { mode: 0o755 }); // a folder that already existed, readable by others
    const store = new Store({ path: join(data, "pw.db"), config: configFor([{ type: "ollama", url: "http://127.0.0.1:1" }]) });
    store.createKey({ clientId: "acme", projectId: "bot", name: "x" });
    for (const f of ["pw.db", "pw.db-wal", "pw.db-shm"]) expect((statSync(join(data, f)).mode & 0o077).toString(8)).toBe("0");
    expect((statSync(data).mode & 0o077).toString(8)).toBe("0");
    store.close();
  });

  it("records a request the app cancelled as client_closed, not as a provider error", async () => {
    const slow = await (await import("./helpers/upstream.ts")).startUpstream(() => new Promise(() => undefined));
    cleanups.push(() => slow.close());
    const hooks = new MemoryHooks();
    const gw = await startGateway(configFor([{ type: "ollama", url: slow.url }]), hooks);
    cleanups.push(() => gw.close());
    await fetch(`${gw.url}/v1/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${TEST_KEY}` },
      body: JSON.stringify(bodyFor("openai", "s", "hoi", false)),
      signal: AbortSignal.timeout(300),
    }).catch(() => undefined);
    await new Promise((r) => setTimeout(r, 200));
    expect(hooks.records[0]?.errorCode).toBe("client_closed");
  });
});

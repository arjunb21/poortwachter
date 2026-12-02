import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { GatewayError } from "../src/errors.ts";
import type { RequestRecord } from "../src/hooks.ts";
import { Store } from "../src/storage/store.ts";
import { configFor } from "./helpers/gateway.ts";

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

function open(now = () => Date.UTC(2026, 11, 15, 12), overrides: Record<string, unknown> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "pw-store-"));
  dirs.push(dir);
  const config = configFor([{ type: "ollama", url: "http://127.0.0.1:1" }], {
    clients: [
      { id: "acme", name: "Acme BV", budget: { monthly: 10, warn_at_percent: 80 }, projects: [{ id: "bot", name: "Bot" }, { id: "hr", name: "HR", budget: { monthly: 2 } }] },
      { id: "globex", name: "Globex", budget: { monthly: 5 } },
    ],
    // up1/upstream-model: EUR 1 per million input tokens, EUR 2 per million output tokens
    ...overrides,
  });
  const path = join(dir, "pw.db");
  return { store: new Store({ path, config, now }), path, config };
}

function record(overrides: Partial<RequestRecord> = {}): RequestRecord {
  return {
    id: Math.random().toString(36).slice(2),
    startedAt: Date.UTC(2026, 11, 15, 12),
    caller: { keyId: "k", clientId: "acme", projectId: "bot" },
    endpoint: "openai",
    modelRequested: "assistant",
    stream: false,
    route: { provider: "up1", model: "upstream-model" },
    attempts: [{ provider: "up1", model: "upstream-model" }],
    httpStatus: 200,
    errorCode: undefined,
    latencyMs: 12,
    usage: { inputTokens: 1_000_000, outputTokens: 500_000, estimated: false },
    piiCounts: { PERSOON: 2, BSN: 1 },
    redactedMessages: [{ role: "user", content: "Hoi [PERSOON_1]" }],
    redactedResponse: "Dag [PERSOON_1]",
    ...overrides,
  };
}

describe("virtual keys", () => {
  it("creates a key that authenticates as its client and project, and stores only a hash", () => {
    const { store } = open();
    const created = store.createKey({ clientId: "acme", projectId: "bot", name: "website" });
    expect(created.key).toMatch(/^pwk_[A-Za-z0-9_-]{43}$/);
    expect(store.authenticate(created.key)).toEqual({ keyId: created.id, clientId: "acme", projectId: "bot" });
    const rows = JSON.stringify(store.db.prepare("SELECT * FROM api_keys").all());
    expect(rows).not.toContain(created.key);
    expect(rows).not.toContain(created.key.slice(4));
  });

  it("refuses unknown, missing and revoked keys with 401", () => {
    const { store } = open();
    const created = store.createKey({ clientId: "acme", projectId: "bot", name: "x" });
    for (const k of [undefined, "", "pwk_nope", created.key + "x"]) {
      expect(() => store.authenticate(k)).toThrow(GatewayError);
    }
    store.revokeKey(created.id);
    expect(() => store.authenticate(created.key)).toThrow(/Invalid or missing API key/);
  });

  it("refuses to create a key for a client or project that is not in the config", () => {
    const { store } = open();
    expect(() => store.createKey({ clientId: "nope", projectId: "bot", name: "x" })).toThrow();
    expect(() => store.createKey({ clientId: "acme", projectId: "nope", name: "x" })).toThrow();
  });

  it("lists keys without their secret", () => {
    const { store } = open();
    const created = store.createKey({ clientId: "acme", projectId: "bot", name: "website" });
    const list = store.listKeys();
    expect(list).toEqual([expect.objectContaining({ id: created.id, clientId: "acme", projectId: "bot", name: "website", prefix: created.key.slice(0, 10), revokedAt: null })]);
    expect(JSON.stringify(list)).not.toContain(created.key);
  });
});

describe("cost tracking", () => {
  it("computes cost from the configured price per million tokens", () => {
    const { store } = open();
    store.record(record());
    // 1M input x EUR 1 + 0.5M output x EUR 2 = EUR 2.00
    expect(store.spend("acme", "2026-12")).toBeCloseTo(2.0, 6);
    expect(store.spend("acme", "2026-12", "bot")).toBeCloseTo(2.0, 6);
    expect(store.spend("globex", "2026-12")).toBe(0);
  });

  it("stores cost in whole micro-euros, so totals do not drift", () => {
    const { store } = open();
    for (let i = 0; i < 1000; i++) store.record(record({ usage: { inputTokens: 1, outputTokens: 1, estimated: false } }));
    // 1000 x (1 x 1 + 1 x 2) micro-euros = 3000 micro-euros
    expect(store.spend("acme", "2026-12")).toBe(0.003);
  });

  it("charges nothing for a request that failed before a provider answered", () => {
    const { store } = open();
    store.record(record({ httpStatus: 502, errorCode: "providers_unavailable", route: undefined, usage: undefined }));
    expect(store.spend("acme", "2026-12")).toBe(0);
  });

  it("estimates usage when a stream broke before the provider reported it", () => {
    const { store } = open();
    store.record(record({ httpStatus: 502, errorCode: "provider_error", usage: undefined, redactedResponse: "x".repeat(400) }));
    expect(store.spend("acme", "2026-12")).toBeGreaterThan(0);
  });
});

describe("budgets", () => {
  it("allows spending below the warning threshold without a warning", () => {
    const { store } = open();
    store.record(record()); // EUR 2 of 10
    expect(store.checkBudget({ keyId: "k", clientId: "acme", projectId: "bot" })).toEqual({});
  });

  it("warns at the threshold", () => {
    const { store } = open();
    for (let i = 0; i < 4; i++) store.record(record()); // EUR 8 of 10 = 80%
    expect(store.checkBudget({ keyId: "k", clientId: "acme", projectId: "bot" }).warning).toBe("Client acme has used 80% of its monthly budget (EUR 8.00 of EUR 10.00).");
  });

  it("refuses with 402 once the client's monthly budget is used up", () => {
    const { store } = open();
    for (let i = 0; i < 5; i++) store.record(record()); // EUR 10 of 10
    const err = (() => {
      try {
        store.checkBudget({ keyId: "k", clientId: "acme", projectId: "bot" });
      } catch (e) {
        return e as GatewayError;
      }
    })();
    expect(err?.status).toBe(402);
    expect(err?.code).toBe("budget_exceeded");
    expect(err?.message).toBe("The monthly budget for client acme is used up (EUR 10.00 of EUR 10.00). It resets on the 1st (UTC).");
  });

  it("enforces a project budget on its own", () => {
    const { store } = open();
    store.record(record({ caller: { keyId: "k", clientId: "acme", projectId: "hr" } })); // EUR 2 of 2 for hr
    expect(() => store.checkBudget({ keyId: "k", clientId: "acme", projectId: "hr" })).toThrow(/project hr/);
    expect(store.checkBudget({ keyId: "k", clientId: "acme", projectId: "bot" })).toEqual({});
  });

  it("starts again in a new month", () => {
    let now = Date.UTC(2026, 11, 31, 23);
    const { store } = open(() => now);
    for (let i = 0; i < 5; i++) store.record(record({ startedAt: now }));
    expect(() => store.checkBudget({ keyId: "k", clientId: "acme", projectId: "bot" })).toThrow();
    now = Date.UTC(2027, 0, 1, 0, 1);
    expect(store.checkBudget({ keyId: "k", clientId: "acme", projectId: "bot" })).toEqual({});
  });
});

describe("audit log", () => {
  it("stores metadata, redacted content and counts per type", () => {
    const { store } = open();
    store.record(record({ id: "r1" }));
    const row = store.recentRequests(10)[0]!;
    expect(row).toMatchObject({
      id: "r1",
      clientId: "acme",
      projectId: "bot",
      endpoint: "openai",
      modelRequested: "assistant",
      provider: "up1",
      providerModel: "upstream-model",
      httpStatus: 200,
      inputTokens: 1_000_000,
      outputTokens: 500_000,
      costEur: 2,
      piiCounts: { PERSOON: 2, BSN: 1 },
      redactedMessages: [{ role: "user", content: "Hoi [PERSOON_1]" }],
      redactedResponse: "Dag [PERSOON_1]",
    });
  });

  it("can store metadata only, without content", () => {
    const { store } = open(undefined, { storage: { path: "unused", store_redacted_content: false } });
    store.record(record({ id: "r1" }));
    const row = store.recentRequests(10)[0]!;
    expect(row.redactedMessages).toBeNull();
    expect(row.redactedResponse).toBeNull();
  });

  it("deletes audit rows older than the retention period but keeps monthly totals", () => {
    let now = Date.UTC(2026, 11, 1);
    const { store } = open(() => now);
    store.record(record({ id: "old", startedAt: now }));
    now += 31 * 86_400_000;
    store.record(record({ id: "new", startedAt: now }));
    expect(store.purgeExpired()).toBe(1);
    expect(store.recentRequests(10).map((r) => r.id)).toEqual(["new"]);
    expect(store.spend("acme", "2026-12")).toBeCloseTo(2, 6);
  });

  it("counts removed personal data per type per month", () => {
    const { store } = open();
    store.record(record());
    store.record(record({ piiCounts: { BSN: 3, IBAN: 1 } }));
    expect(store.piiTotals("2026-12")).toEqual({ PERSOON: 2, BSN: 4, IBAN: 1 });
  });
});

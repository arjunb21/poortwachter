/** One rule for budget levels, in whole micro-units, shared by the gateway and the dashboard. */
import { describe, expect, it } from "vitest";
import { budgetLevel, percentUsed, toMicros } from "../src/budget.ts";

const budget = (monthly: number, warnAtPercent: number) => ({ monthly, warnAtPercent });

describe("budgetLevel", () => {
  it("is exceeded at the limit and a warning at exactly the warning level", () => {
    expect(budgetLevel(toMicros(10), budget(10, 80))).toBe("exceeded");
    expect(budgetLevel(toMicros(8), budget(10, 80))).toBe("warning");
    expect(budgetLevel(toMicros(8) - 1, budget(10, 80))).toBe("ok");
  });

  it("has no float edge: EUR 57.00 of 100 at a 57% warning level is a warning, at 57%", () => {
    // (57 / 100) * 100 is 56.99999999999999 in floating point.
    expect(budgetLevel(toMicros(57), budget(100, 57))).toBe("warning");
    expect(percentUsed(toMicros(57), budget(100, 57))).toBe(57);
  });

  it("agrees with itself for every whole-euro budget and warning level", () => {
    for (let monthly = 1; monthly <= 300; monthly++) {
      for (let warn = 1; warn <= 100; warn++) {
        const atWarning = toMicros((monthly * warn) / 100);
        const b = budget(monthly, warn);
        const level = budgetLevel(atWarning, b);
        expect(level === "warning" || level === "exceeded", `${monthly}/${warn}`).toBe(true);
        expect(percentUsed(atWarning, b) >= warn, `${monthly}/${warn}`).toBe(true);
      }
    }
  });
});

describe("the gateway's budget check", () => {
  it("sends the warning header at exactly the warning level, where floats would miss it", async () => {
    const { Store } = await import("../src/storage/store.ts");
    const { configFor } = await import("./helpers/gateway.ts");
    const config = configFor([{ type: "ollama", url: "http://127.0.0.1:1" }], {
      clients: [{ id: "c", name: "C", budget: { monthly: 100, warn_at_percent: 57 }, projects: [{ id: "p", name: "P" }] }],
    });
    const now = Date.UTC(2026, 11, 15);
    const store = new Store({ path: ":memory:", config, now: () => now });
    store.record({
      id: "r1",
      startedAt: now,
      caller: { keyId: "k", clientId: "c", projectId: "p" },
      endpoint: "openai",
      modelRequested: "assistant",
      stream: false,
      route: { provider: "up1", model: "upstream-model" },
      attempts: [{ provider: "up1", model: "upstream-model" }],
      httpStatus: 200,
      errorCode: undefined,
      latencyMs: 1,
      usage: { inputTokens: 57_000_000, outputTokens: 0, estimated: false }, // EUR 57.00 at EUR 1 per million
      piiCounts: {},
      redactedMessages: [],
      redactedResponse: "",
    });
    const status = store.checkBudget({ keyId: "k", clientId: "c", projectId: "p" });
    store.close();
    expect(status.warning).toContain("57%");
  });
});

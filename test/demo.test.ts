/** The demo seed: synthetic history that makes every dashboard state visible, without personal data. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { afterEach, describe, expect, it } from "vitest";
import { parseConfig } from "../src/config.ts";
import { buildOverview } from "../src/dashboard/data.ts";
import { Store, monthOf } from "../src/storage/store.ts";
import { DEMO_PROMPTS, demoAdminToken, seedHistory } from "../scripts/demo.ts";
import { findLeaks } from "./helpers/fixtures.ts";

const config = parseConfig(parse(readFileSync(join(import.meta.dirname, "..", "demo", "demo.yaml"), "utf8")));
const NOW = Date.UTC(2026, 11, 20, 10, 0, 0);

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
});

describe("demo seed", () => {
  it("fills six months and shows a client in warning and one over budget", () => {
    const store = new Store({ path: ":memory:", config, now: () => NOW });
    cleanups.push(() => store.close());
    seedHistory(store, config, NOW);
    const o = buildOverview(store, config, monthOf(NOW), NOW);
    const status = Object.fromEntries(o.clients.map((c) => [c.id, c.status]));
    expect(status).toEqual({ verzekeringen: "warning", logistiek: "ok", studio: "exceeded" });
    expect(o.history.every((h) => h.costEur > 0)).toBe(true);
    expect(o.totals.piiItems).toBeGreaterThan(0);
  });

  it.each([Date.UTC(2026, 11, 1, 0, 30), Date.UTC(2026, 11, 2, 10), Date.UTC(2026, 11, 20, 10)])("keeps every past month within each client's hard limit (now %i)", (now) => {
    const store = new Store({ path: ":memory:", config, now: () => now });
    cleanups.push(() => store.close());
    seedHistory(store, config, now);
    const current = new Date(now);
    for (let back = 1; back <= 5; back++) {
      const month = monthOf(Date.UTC(current.getUTCFullYear(), current.getUTCMonth() - back, 15));
      for (const c of buildOverview(store, config, month, now).clients) expect(c.spentEur, `${c.id} in ${month}`).toBeLessThanOrEqual(c.budgetEur);
    }
  });

  it("stores only placeholders, never the personal data in the demo prompts", () => {
    const store = new Store({ path: ":memory:", config, now: () => NOW });
    cleanups.push(() => store.close());
    seedHistory(store, config, NOW);
    const stored = JSON.stringify(store.recentRequests(500));
    const planted = DEMO_PROMPTS.flatMap((p) => p.personalData);
    expect(planted.length).toBeGreaterThan(5);
    expect(findLeaks(stored, planted)).toEqual([]);
  });
});

describe("demo admin token", () => {
  it("prints a token it generated itself", () => {
    const t = demoAdminToken(undefined);
    expect(t.token.length).toBeGreaterThanOrEqual(16);
    expect(t.notice).toContain(t.token);
  });

  it("never prints a token taken from the environment, which may be a real one", () => {
    const real = "a-real-admin-token-from-the-shell";
    const t = demoAdminToken(real);
    expect(t.token).toBe(real);
    expect(t.notice).not.toContain(real);
  });
});

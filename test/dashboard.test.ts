/** The admin dashboard: data shaping, admin authentication, static serving and privacy of what it shows. */
import { afterEach, describe, expect, it } from "vitest";
import { buildOverview } from "../src/dashboard/data.ts";
import { registerDashboard } from "../src/dashboard/routes.ts";
import type { RequestRecord } from "../src/hooks.ts";
import { buildServer } from "../src/server.ts";
import { Store, monthOf } from "../src/storage/store.ts";
import { bodyFor, send } from "./helpers/client.ts";
import { startEchoUpstream } from "./helpers/echo-upstream.ts";
import { SYSTEM_TEXT, USER_TEXT, findLeaks } from "./helpers/fixtures.ts";
import { configFor } from "./helpers/gateway.ts";

const ADMIN = "admin-token-for-tests-0123456789";
const DEC = Date.UTC(2026, 11, 15, 12, 0, 0);

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

/** acme: EUR 10 budget, warn at 80%, project bot has its own EUR 5 budget. globex: EUR 5. */
function testConfig(upstreamUrl = "http://127.0.0.1:1") {
  return configFor([{ type: "ollama", url: upstreamUrl }], {
    clients: [
      { id: "acme", name: "Acme BV", budget: { monthly: 10, warn_at_percent: 80 }, projects: [{ id: "bot", name: "Support bot", budget: { monthly: 5 } }, { id: "hr", name: "HR assistant" }] },
      { id: "globex", name: "Globex", budget: { monthly: 5 }, projects: [{ id: "web", name: "Website" }] },
    ],
  });
}

/** Book a request costing `eur` (input tokens at EUR 1 per million). */
function book(store: Store, clientId: string, projectId: string, eur: number, extra: Partial<RequestRecord> = {}, ts = DEC) {
  store.record({
    id: `r${Math.random().toString(16).slice(2)}`,
    startedAt: ts,
    caller: { keyId: "k", clientId, projectId },
    endpoint: "openai",
    modelRequested: "assistant",
    stream: false,
    route: { provider: "up1", model: "upstream-model" },
    attempts: [{ provider: "up1", model: "upstream-model" }],
    httpStatus: 200,
    errorCode: undefined,
    latencyMs: 120,
    usage: { inputTokens: Math.round(eur * 1_000_000), outputTokens: 0, estimated: false },
    piiCounts: {},
    redactedMessages: [{ role: "user", content: "Hallo [PERSOON_1]" }],
    redactedResponse: "Dag [PERSOON_1]",
    ...extra,
  });
}

describe("overview data", () => {
  it("gives cost and budget status per client and project for the month", () => {
    const config = testConfig();
    const store = new Store({ path: ":memory:", config, now: () => DEC });
    cleanups.push(() => store.close());
    book(store, "acme", "bot", 5.5); // bot over its own EUR 5 budget
    book(store, "acme", "hr", 2.7); // acme total 8.2 of 10: warning (>= 80%)
    book(store, "globex", "web", 1);
    book(store, "globex", "web", 3, {}, Date.UTC(2026, 10, 3)); // November: not in December's numbers

    const o = buildOverview(store, config, "2026-12", DEC);
    expect(o.month).toBe("2026-12");
    expect(o.currency).toBe("EUR");
    const acme = o.clients.find((c) => c.id === "acme")!;
    expect(acme).toMatchObject({ name: "Acme BV", budgetEur: 10, warnAtPercent: 80, status: "warning" });
    expect(acme.spentEur).toBeCloseTo(8.2);
    expect(acme.projects.find((p) => p.id === "bot")).toMatchObject({ budgetEur: 5, status: "exceeded" });
    expect(acme.projects.find((p) => p.id === "hr")).toMatchObject({ budgetEur: null, status: null });
    expect(acme.projects.find((p) => p.id === "hr")!.spentEur).toBeCloseTo(2.7);
    const globex = o.clients.find((c) => c.id === "globex")!;
    expect(globex.status).toBe("ok");
    expect(globex.spentEur).toBeCloseTo(1);

    expect(o.totals.requests).toBe(3);
    expect(o.totals.costEur).toBeCloseTo(9.2);
    // Six months of history, oldest first, ending with the selected month.
    expect(o.history.map((h) => h.month)).toEqual(["2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"]);
    expect(o.history.at(-2)!.costEur).toBeCloseTo(3);
  });

  it("adds up spending exactly, so the dashboard never says 'warning' where the gateway already refuses", () => {
    const config = configFor([{ type: "ollama", url: "http://127.0.0.1:1" }], {
      clients: [{ id: "trio", name: "Trio", budget: { monthly: 10 }, projects: [{ id: "a", name: "A" }, { id: "b", name: "B" }, { id: "c", name: "C" }] }],
    });
    const store = new Store({ path: ":memory:", config, now: () => DEC });
    cleanups.push(() => store.close());
    // As floats, 0.01 + 8.04 + 1.95 is 9.999999999999998: just under the EUR 10 budget.
    book(store, "trio", "a", 0.01);
    book(store, "trio", "b", 8.04);
    book(store, "trio", "c", 1.95);
    expect(store.spend("trio", "2026-12")).toBe(10); // what the gateway enforces
    const trio = buildOverview(store, config, "2026-12", DEC).clients[0]!;
    expect(trio.spentEur).toBe(10);
    expect(trio.status).toBe("exceeded");
  });

  it("names the current month and offers the same six months whichever month is shown", () => {
    const config = testConfig();
    const store = new Store({ path: ":memory:", config, now: () => DEC });
    cleanups.push(() => store.close());
    const july = buildOverview(store, config, "2026-07", DEC);
    expect(july.currentMonth).toBe("2026-12");
    expect(july.months).toEqual(["2026-12", "2026-11", "2026-10", "2026-09", "2026-08", "2026-07"]);
    expect(buildOverview(store, config, "2026-12", DEC).months).toEqual(july.months);
  });

  it("lists every personal-data type, also those with zero items", () => {
    const config = testConfig();
    const store = new Store({ path: ":memory:", config, now: () => DEC });
    cleanups.push(() => store.close());
    book(store, "acme", "hr", 0.01, { piiCounts: { PERSOON: 3, BSN: 1 } });
    book(store, "acme", "hr", 0.01, { piiCounts: { PERSOON: 1, IBAN: 2 } });
    const o = buildOverview(store, config, "2026-12", DEC);
    expect(o.pii).toEqual({ PERSOON: 4, BSN: 1, IBAN: 2, EMAIL: 0, TELEFOON: 0, ADRES: 0, POSTCODE: 0, GEBOORTEDATUM: 0 });
    expect(o.totals.piiItems).toBe(7);
  });

  it("shows a client with no spending yet, at zero", () => {
    const config = testConfig();
    const store = new Store({ path: ":memory:", config, now: () => DEC });
    cleanups.push(() => store.close());
    const o = buildOverview(store, config, "2026-12", DEC);
    expect(o.clients.map((c) => [c.id, c.spentEur, c.status])).toEqual([
      ["acme", 0, "ok"],
      ["globex", 0, "ok"],
    ]);
    expect(o.usage).toEqual([]);
  });
});

async function dashboardServer(options: { upstreamUrl?: string; demo?: boolean; trustProxy?: string[] } = {}) {
  const config = testConfig(options.upstreamUrl);
  if (options.trustProxy !== undefined) config.server.trustProxy = options.trustProxy;
  const store = new Store({ path: ":memory:", config });
  const register = (a: Parameters<typeof registerDashboard>[0]) => registerDashboard(a, { store, config, adminToken: ADMIN, ...(options.demo ? { demo: true } : {}) });
  const app = await buildServer({ config, hooks: store, logStream: { write: () => true } as never, register });
  await app.listen({ port: 0, host: "127.0.0.1" });
  const address = app.server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  cleanups.push(async () => {
    await app.close();
    store.close();
  });
  return { url: `http://127.0.0.1:${port}`, store, config };
}

const admin = (url: string, token = ADMIN) => fetch(url, { headers: { authorization: `Bearer ${token}` } });

describe("dashboard API", () => {
  it("refuses requests without the admin token, or with a wrong one", async () => {
    const { url } = await dashboardServer();
    expect((await fetch(`${url}/dashboard/api/overview`)).status).toBe(401);
    expect((await admin(`${url}/dashboard/api/overview`, "wrong-token")).status).toBe(401);
    expect((await admin(`${url}/dashboard/api/overview`, `${ADMIN}x`)).status).toBe(401);
    expect((await admin(`${url}/dashboard/api/requests`, "")).status).toBe(401);
  });

  it("does not accept a virtual API key as the admin token", async () => {
    const { url, store } = await dashboardServer();
    const { key } = store.createKey({ clientId: "acme", projectId: "hr", name: "x" });
    expect((await admin(`${url}/dashboard/api/overview`, key)).status).toBe(401);
  });

  it("slows down repeated wrong tokens", async () => {
    const { url } = await dashboardServer();
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) statuses.push((await admin(`${url}/dashboard/api/overview`, `guess-${i}`)).status);
    expect(statuses.slice(0, 10).every((s) => s === 401)).toBe(true);
    expect(statuses.at(-1)).toBe(429);
  });

  it("behind a trusted proxy, limits wrong tokens per client, so one client cannot lock the admin out", async () => {
    const { url } = await dashboardServer({ trustProxy: ["127.0.0.1"] });
    const from = (ip: string, token: string) => fetch(`${url}/dashboard/api/overview`, { headers: { authorization: `Bearer ${token}`, "x-forwarded-for": ip } });
    for (let i = 0; i < 12; i++) await from("198.51.100.9", `guess-${i}`);
    expect((await from("198.51.100.9", ADMIN)).status).toBe(429);
    expect((await from("203.0.113.5", ADMIN)).status).toBe(200);
  });

  it("returns the overview for the current month by default, and for a chosen month", async () => {
    const { url } = await dashboardServer();
    const res = await admin(`${url}/dashboard/api/overview`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as { month: string; clients: unknown[] };
    expect(body.month).toBe(monthOf(Date.now()));
    expect(body.clients).toHaveLength(2);
    const nov = (await (await admin(`${url}/dashboard/api/overview?month=2026-11`)).json()) as { month: string };
    expect(nov.month).toBe("2026-11");
  });

  it("says whether it is showing demo data, so the page can label it", async () => {
    const real = (await (await admin(`${(await dashboardServer()).url}/dashboard/api/overview`)).json()) as { demo: boolean };
    expect(real.demo).toBe(false);
    const demo = (await (await admin(`${(await dashboardServer({ demo: true })).url}/dashboard/api/overview`)).json()) as { demo: boolean };
    expect(demo.demo).toBe(true);
  });

  it("rejects a malformed month", async () => {
    const { url } = await dashboardServer();
    for (const m of ["2026-13", "26-12", "2026-1", "abc", "2026-12-01"]) expect((await admin(`${url}/dashboard/api/overview?month=${m}`)).status).toBe(400);
  });

  it("caps the number of recent requests", async () => {
    const { url, store } = await dashboardServer();
    for (let i = 0; i < 5; i++) book(store, "acme", "hr", 0.01, {}, Date.now());
    const body = (await (await admin(`${url}/dashboard/api/requests?limit=3`)).json()) as { requests: unknown[] };
    expect(body.requests).toHaveLength(3);
    expect((await admin(`${url}/dashboard/api/requests?limit=abc`)).status).toBe(400);
  });

  it("never shows planted personal data: only what was stored, which is redacted", async () => {
    const upstream = await startEchoUpstream("ollama");
    cleanups.push(() => upstream.close());
    const { url, store } = await dashboardServer({ upstreamUrl: upstream.url });
    const { key } = store.createKey({ clientId: "acme", projectId: "hr", name: "x" });
    for (const stream of [false, true]) {
      const res = await send(url, "openai", bodyFor("openai", SYSTEM_TEXT, USER_TEXT, stream), key);
      expect(res.status).toBe(200);
      await res.text();
    }
    const overview = await (await admin(`${url}/dashboard/api/overview`)).text();
    const requests = await (await admin(`${url}/dashboard/api/requests`)).text();
    expect(findLeaks(overview + requests)).toEqual([]);
    expect(requests).toContain("[PERSOON_1]");
    expect(JSON.parse(overview).pii.BSN).toBe(4);
  });
});

describe("dashboard page", () => {
  it("is served with a strict Content Security Policy and no inline script or style", async () => {
    const { url } = await dashboardServer();
    const redirect = await fetch(`${url}/dashboard`, { redirect: "manual" });
    expect(redirect.status).toBe(302);
    expect(redirect.headers.get("location")).toBe("/dashboard/");

    const res = await fetch(`${url}/dashboard/`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/^text\/html/);
    const csp = res.headers.get("content-security-policy") ?? "";
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain("unsafe-inline");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    const html = await res.text();
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/);
    expect(html).not.toMatch(/\sstyle=/);
    expect(html).not.toMatch(/<style/);
    expect(html).not.toMatch(/\son[a-z]+=/);
  });

  it("serves only its own assets, with the right types", async () => {
    const { url } = await dashboardServer();
    const js = await fetch(`${url}/dashboard/assets/app.js`);
    expect(js.status).toBe(200);
    expect(js.headers.get("content-type")).toMatch(/^text\/javascript/);
    const css = await fetch(`${url}/dashboard/assets/app.css`);
    expect(css.headers.get("content-type")).toMatch(/^text\/css/);
    for (const path of ["/dashboard/assets/nope.js", "/dashboard/assets/..%2f..%2fpackage.json", "/dashboard/assets/%2e%2e/routes.ts"]) {
      expect((await fetch(`${url}${path}`)).status).toBe(404);
    }
  });
});

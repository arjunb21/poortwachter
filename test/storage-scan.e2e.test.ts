/**
 * Raw personal data must never be written anywhere.
 *
 * A real gateway with real SQLite storage handles a mix of requests full of
 * planted personal data: both API formats, streaming and not, a failover, a
 * stream that breaks halfway, a budget refusal, broken JSON, an unknown model
 * name made of personal data, and a reply in which the model invents new
 * personal data. Then the database files (main file, WAL and shared memory)
 * are read byte by byte, together with the server log, and searched for every
 * planted value in every spelling. Finding one fails the test.
 */
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { Store } from "../src/storage/store.ts";
import { startEchoUpstream } from "./helpers/echo-upstream.ts";
import { bodyFor, replyText, send } from "./helpers/client.ts";
import { PLANTED_VALUES, SYSTEM_TEXT, USER_TEXT, findLeaks } from "./helpers/fixtures.ts";
import { configFor, startGateway } from "./helpers/gateway.ts";
import { json, startUpstream } from "./helpers/upstream.ts";

const INVENTED = ["Joost Bakker", "NL20INGB0001234567", "joost@example.org"];
const dir = mkdtempSync(join(tmpdir(), "pw-scan-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("storage scan", () => {
  it("finds no planted personal data in the database files or the logs", async () => {
    const echo = await startEchoUpstream("openai");
    // A provider that answers with personal data the model "invented".
    const inventive = await startUpstream((_r, res) =>
      json(res, 200, { message: { role: "assistant", content: `Bel ${INVENTED[0]} of maak over naar ${INVENTED[1]}, mail ${INVENTED[2]}.` }, done: true, prompt_eval_count: 5, eval_count: 5 }),
    );
    const breaking = await startUpstream((_r, res) => {
      res.writeHead(200, { "content-type": "application/x-ndjson" });
      res.write(JSON.stringify({ message: { content: "Beste [PERSOON_1], uw BSN [BSN_1]" }, done: false }) + "\n");
      res.end(JSON.stringify({ error: "crash" }) + "\n");
    });

    const config = configFor(
      [
        { type: "ollama", url: "http://127.0.0.1:9" }, // down: forces failover
        { type: "openai", url: echo.url },
      ],
      { storage: { path: join(dir, "pw.db"), retention_days: 30 } },
    );
    // Extra model names routed to the inventive and the breaking providers.
    config.providers.inventive = { type: "ollama", baseUrl: inventive.url, timeoutMs: 5000 };
    config.providers.breaking = { type: "ollama", baseUrl: breaking.url, timeoutMs: 5000 };
    config.models.push({ name: "inventive", routes: [{ provider: "inventive", model: "m" }] }, { name: "breaking", routes: [{ provider: "breaking", model: "m" }] });
    config.prices.models.push({ provider: "inventive", model: "m", inputPerMillion: 1, outputPerMillion: 1 }, { provider: "breaking", model: "m", inputPerMillion: 1, outputPerMillion: 1 });
    config.clients.push({ id: "tiny", name: "Tiny budget", budget: { monthly: 0.000001, warnAtPercent: 80 }, projects: [{ id: "p", name: "P" }] });

    const store = new Store({ path: join(dir, "pw.db"), config });
    const key = store.createKey({ clientId: "acme", projectId: "bot", name: "scan test" }).key;
    const tinyKey = store.createKey({ clientId: "tiny", projectId: "p", name: "tiny" }).key;
    const gw = await startGateway(config, store);

    for (const format of ["openai", "anthropic"] as const) {
      for (const stream of [false, true]) {
        const res = await send(gw.url, format, bodyFor(format, SYSTEM_TEXT, USER_TEXT, stream), key);
        expect(res.status).toBe(200);
        expect((await replyText(format, res)).text).toContain("Sanne de Vries");
      }
    }
    // The model invents personal data in its reply.
    expect((await replyText("openai", await send(gw.url, "openai", { ...bodyFor("openai", SYSTEM_TEXT, USER_TEXT, false), model: "inventive" }, key))).text).toContain(INVENTED[0]);
    // A stream that breaks halfway.
    await (await send(gw.url, "anthropic", { ...bodyFor("anthropic", SYSTEM_TEXT, USER_TEXT, true), model: "breaking" }, key)).text();
    // Budget refusals (the first request uses up the tiny budget, the second is refused).
    await (await send(gw.url, "openai", bodyFor("openai", SYSTEM_TEXT, USER_TEXT, false), tinyKey)).text();
    expect((await send(gw.url, "openai", bodyFor("openai", SYSTEM_TEXT, USER_TEXT, false), tinyKey)).status).toBe(402);
    // Broken JSON and a model name made of personal data.
    await fetch(`${gw.url}/v1/chat/completions`, { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: `{"messages":"${USER_TEXT}` });
    expect((await send(gw.url, "openai", { ...bodyFor("openai", "s", USER_TEXT, false), model: "Sanne de Vries 111222333" }, key)).status).toBe(404);

    await gw.close();
    const rows = store.recentRequests(100);
    store.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");

    // The scan is meaningful only if content was actually stored.
    expect(rows.length).toBeGreaterThanOrEqual(8);
    const stored = JSON.stringify(rows);
    expect(stored).toContain("[PERSOON_1]");
    expect(stored).toContain("[IBAN_2]");
    expect(rows.some((r) => r.attempts.length === 2 && r.attempts[0]!.error !== undefined)).toBe(true);
    store.close();

    const files = readdirSync(dir);
    expect(files).toContain("pw.db");
    const everything = PLANTED_VALUES.concat(INVENTED);
    for (const f of files) {
      const bytes = readFileSync(join(dir, f));
      expect({ file: f, leaks: findLeaks(bytes.toString("utf8"), everything) }).toEqual({ file: f, leaks: [] });
      expect({ file: f, leaks: findLeaks(bytes.toString("latin1"), everything) }).toEqual({ file: f, leaks: [] });
    }
    expect(findLeaks(gw.logs(), everything)).toEqual([]);

    await Promise.all([echo.close(), inventive.close(), breaking.close()]);
  });
});

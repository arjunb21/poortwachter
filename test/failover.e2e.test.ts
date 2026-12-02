/**
 * Failover through the whole gateway: the primary provider goes down in the
 * middle of a session, requests move to the backup, and the audit log shows it.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { Store } from "../src/storage/store.ts";
import { startEchoUpstream } from "./helpers/echo-upstream.ts";
import { bodyFor, replyText, send } from "./helpers/client.ts";
import { USER_TEXT } from "./helpers/fixtures.ts";
import { configFor, startGateway } from "./helpers/gateway.ts";

const dir = mkdtempSync(join(tmpdir(), "pw-failover-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("failover", () => {
  it("moves to the backup provider when the primary goes down, for JSON and streams", async () => {
    const primary = await startEchoUpstream("ollama");
    const backup = await startEchoUpstream("anthropic");
    const config = configFor([
      { type: "ollama", url: primary.url },
      { type: "anthropic", url: backup.url },
    ]);
    const store = new Store({ path: join(dir, "f.db"), config });
    const key = store.createKey({ clientId: "acme", projectId: "bot", name: "t" }).key;
    const gw = await startGateway(config, store);

    // 1. Primary up: it answers.
    expect((await send(gw.url, "openai", bodyFor("openai", "s", USER_TEXT, false), key)).status).toBe(200);
    expect(primary.requests).toHaveLength(1);
    expect(backup.requests).toHaveLength(0);

    // 2. Primary goes down.
    await primary.close();

    // 3. Both formats, streaming and not, still get a full, restored answer from the backup.
    for (const format of ["openai", "anthropic"] as const) {
      for (const stream of [false, true]) {
        const res = await send(gw.url, format, bodyFor(format, "s", USER_TEXT, stream), key);
        expect(res.status).toBe(200);
        expect((await replyText(format, res)).text).toBe(`Ontvangen: ${USER_TEXT}`);
      }
    }
    expect(backup.requests).toHaveLength(4);

    // 4. The audit log shows the failover on the first request after the outage
    //    (later ones skip the primary while it cools down).
    const rows = store.recentRequests(10).reverse();
    expect(rows[0]!.provider).toBe("up1");
    expect(rows[1]!.provider).toBe("up2");
    expect(rows[1]!.attempts).toEqual([
      { provider: "up1", model: "upstream-model", error: "up1 could not be reached" },
      { provider: "up2", model: "upstream-model" },
    ]);
    expect(rows.slice(2).every((r) => r.provider === "up2")).toBe(true);

    await gw.close();
    store.close();
    await backup.close();
  });
});

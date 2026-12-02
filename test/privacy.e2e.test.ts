/**
 * THE KEY TEST. Planted Dutch personal data must never reach a provider.
 *
 * For every combination of client format (OpenAI, Anthropic), provider wire
 * format (Ollama, OpenAI, Anthropic) and streaming on/off, a request full of
 * synthetic personal data goes through a real gateway on a real port to a fake
 * provider that records every byte it receives. The test then checks:
 *   1. none of the planted values appears in what the provider received, in any form;
 *   2. the provider did receive placeholders instead;
 *   3. the app gets its real values back, also when placeholders were split over stream chunks.
 */
import { afterEach, describe, expect, it } from "vitest";
import { startEchoUpstream, type WireType } from "./helpers/echo-upstream.ts";
import { bodyFor, replyText, send, type ClientFormat } from "./helpers/client.ts";
import { PLANTED_VALUES, SYSTEM_TEXT, USER_TEXT, findLeaks } from "./helpers/fixtures.ts";
import { configFor, startGateway } from "./helpers/gateway.ts";
import type { Upstream } from "./helpers/upstream.ts";

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

const cases: [ClientFormat, WireType, boolean][] = [];
for (const client of ["openai", "anthropic"] as const) {
  for (const wire of ["ollama", "openai", "anthropic"] as const) {
    for (const stream of [false, true]) cases.push([client, wire, stream]);
  }
}

describe("planted personal data never reaches the provider", () => {
  it.each(cases)("client %s -> provider %s, stream=%s", async (client, wire, stream) => {
    const upstream: Upstream = await startEchoUpstream(wire);
    cleanups.push(() => upstream.close());
    const gw = await startGateway(configFor([{ type: wire, url: upstream.url }]));
    cleanups.push(() => gw.close());

    const res = await send(gw.url, client, bodyFor(client, SYSTEM_TEXT, USER_TEXT, stream));
    expect(res.status).toBe(200);
    const { text } = await replyText(client, res);

    // 1. Nothing planted reached the provider, in any spelling.
    expect(upstream.requests).toHaveLength(1);
    const wireBytes = upstream.requests.map((r) => r.body + JSON.stringify(r.headers)).join("\n");
    expect(findLeaks(wireBytes)).toEqual([]);

    // 2. It received placeholders instead.
    expect(wireBytes).toContain("[PERSOON_1]");
    expect(wireBytes).toContain("[BSN_1]");
    expect(wireBytes).toContain("[IBAN_2]");

    // 3. The app got the real values back, even though the stream split the placeholders.
    expect(text).toBe(`Ontvangen: ${USER_TEXT}`);
    for (const value of PLANTED_VALUES.filter((v) => USER_TEXT.includes(v))) expect(text).toContain(value);
    expect(text).not.toMatch(/\[[A-Z_]+_\d+\]/);
  });
});

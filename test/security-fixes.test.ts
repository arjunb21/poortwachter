/** Regression tests for the Phase 1+2 security review findings. */
import { estimateTokens } from "../src/providers/http.ts";
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { RequestRedactor } from "../src/privacy/redactor.ts";
import { normalizeText } from "../src/privacy/normalize.ts";
import type { Provider, ProviderCall } from "../src/providers/types.ts";
import { buildServer } from "../src/server.ts";
import { Store, monthOf } from "../src/storage/store.ts";
import type { ChatResult, StreamEvent } from "../src/types.ts";
import { bodyFor, replyText, send } from "./helpers/client.ts";
import { startEchoUpstream } from "./helpers/echo-upstream.ts";
import { findLeaks } from "./helpers/fixtures.ts";
import { MemoryHooks, TEST_KEY, configFor, startGateway } from "./helpers/gateway.ts";

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

const NBSP = " ";
const NNBSP = " ";
const NB_HYPHEN = "‑";
const EN_DASH = "–";
const ZWSP = "​";

/** Text as it comes out of Word, Outlook, a PDF or an HTML page: odd spaces, dashes and invisible characters. */
const PASTED =
  `IBAN NL91${NBSP}ABNA${NBSP}0417${NBSP}1643${NBSP}00, bel 06${NBSP}12345678 of 06${NB_HYPHEN}12345678 of 06${EN_DASH}12345678. ` +
  `Postcode 1234${NNBSP}AB. BSN 111${NBSP}222${NBSP}333 en ＢＳＮ １２３４５６７８２. ` +
  `Mail sanne.devries@exam${ZWSP}ple.nl. Groet, Sanne${NBSP}de${NBSP}Vries.`;

const PASTED_VALUES = ["NL91 ABNA 0417 1643 00", "06-12345678", "1234 AB", "111222333", "123456782", "sanne.devries@example.nl", "Sanne de Vries", "de Vries"];

describe("text with Unicode spaces, dashes and invisible characters", () => {
  it("normalizes to plain spaces, hyphens and ASCII digits without invisible characters", () => {
    expect(normalizeText(`a${NBSP}b${NNBSP}c${NB_HYPHEN}d${EN_DASH}e${ZWSP}f１２`)).toBe("a b c-d-ef12");
    // Line breaks and tabs are kept: they are structure, not spacing tricks.
    expect(normalizeText("a\nb\tc")).toBe("a\nb\tc");
  });

  it("is redacted like ordinary text", () => {
    const { request, counts } = new RequestRedactor({ language: "nl" }).redact({ model: "m", stream: false, messages: [{ role: "user", content: PASTED }] });
    expect(findLeaks(request.messages[0]!.content, PASTED_VALUES)).toEqual([]);
    expect(counts.IBAN).toBe(1);
    expect(counts.BSN).toBe(2);
    expect(counts.POSTCODE).toBe(1);
    expect(counts.EMAIL).toBe(1);
    expect(counts.TELEFOON).toBe(3);
    expect(counts.PERSOON).toBe(1);
  });

  it.each([false, true])("never reaches the provider through the gateway (stream=%s)", async (stream) => {
    const upstream = await startEchoUpstream("ollama");
    cleanups.push(() => upstream.close());
    const gw = await startGateway(configFor([{ type: "ollama", url: upstream.url }]));
    cleanups.push(() => gw.close());

    const res = await send(gw.url, "openai", bodyFor("openai", "Je bent een assistent.", PASTED, stream));
    expect(res.status).toBe(200);
    const { text } = await replyText("openai", res);

    const wire = upstream.requests.map((r) => r.body).join("\n");
    expect(findLeaks(wire, PASTED_VALUES)).toEqual([]);
    // The app gets its values back in normalized spelling. One number written three ways is one
    // placeholder (Waakhond maps equal values to the same placeholder), so it comes back in its first spelling.
    expect(text).not.toMatch(/\[[A-Z_]+_\d+\]/);
    const flat = (s: string) => s.replace(/[\s-]/g, "");
    expect(flat(text)).toBe(flat(`Ontvangen: ${normalizeText(PASTED)}`));
  });
});

/** Never answers, but gives up when the call is cancelled, like a real fetch does. */
const hang = (signal: AbortSignal) =>
  new Promise<never>((_resolve, reject) => signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true }));

/** A provider whose answers we control, to test billing and streaming edge cases. */
class ScriptedProvider implements Provider {
  readonly name = "scripted";
  calls = 0;
  completeImpl: (call: ProviderCall) => Promise<ChatResult> = (call) => hang(call.signal);
  streamImpl: (call: ProviderCall) => AsyncIterable<StreamEvent> = (call) => ({ [Symbol.asyncIterator]: () => ({ next: () => hang(call.signal) }) });
  complete(call: ProviderCall) {
    this.calls++;
    return this.completeImpl(call);
  }
  stream(call: ProviderCall) {
    this.calls++;
    return this.streamImpl(call);
  }
}

async function gatewayWith(provider: Provider, options: { store?: boolean; config?: Record<string, unknown>; streamWriteTimeoutMs?: number } = {}) {
  const config = configFor([{ type: "ollama", url: "http://127.0.0.1:1" }], options.config ?? {});
  const store = options.store ? new Store({ path: ":memory:", config }) : undefined;
  const hooks = store ?? new MemoryHooks();
  const key = store ? store.createKey({ clientId: "acme", projectId: "bot", name: "test" }).key : TEST_KEY;
  const app = await buildServer({
    config,
    hooks,
    providers: new Map([["up1", provider]]),
    logStream: { write: () => true } as never,
    ...(options.streamWriteTimeoutMs ? { streamWriteTimeoutMs: options.streamWriteTimeoutMs } : {}),
  });
  await app.listen({ port: 0, host: "127.0.0.1" });
  const address = app.server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  cleanups.push(async () => {
    await app.close();
    store?.close();
  });
  return { url: `http://127.0.0.1:${port}`, port, key, store, hooks };
}

const post = (url: string, key: string, body: unknown, signal?: AbortSignal) =>
  fetch(`${url}/v1/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: JSON.stringify(body),
    ...(signal ? { signal } : {}),
  });

const settle = () => new Promise((r) => setTimeout(r, 150));

describe("a request the app cancels", () => {
  it.each([false, true])("is still charged for the provider call that was sent (stream=%s)", async (stream) => {
    const provider = new ScriptedProvider();
    const gw = await gatewayWith(provider, { store: true });
    const body = bodyFor("openai", "Je bent een assistent.", "Vat dit dossier samen. ".repeat(400), stream);
    await post(gw.url, gw.key, body, AbortSignal.timeout(200)).catch(() => undefined);
    await settle();

    const [row] = gw.store!.recentRequests(1);
    expect(row?.errorCode).toBe("client_closed");
    expect(row?.provider).toBe("up1");
    expect(row?.usageEstimated).toBe(true);
    expect(row?.inputTokens).toBeGreaterThan(1000);
    expect(gw.store!.spend("acme", monthOf(Date.now()))).toBeGreaterThan(0);
  });

  it("mid-stream is charged for input even when no text arrived yet", async () => {
    const provider = new ScriptedProvider();
    provider.streamImpl = async function* (call) {
      yield { type: "text", text: "" };
      await hang(call.signal);
    };
    const gw = await gatewayWith(provider, { store: true });
    const res = await post(gw.url, gw.key, bodyFor("openai", "s", "Vat dit samen. ".repeat(400), true));
    const reader = res.body!.getReader();
    await reader.read();
    await reader.cancel();
    await settle();
    const [row] = gw.store!.recentRequests(1);
    expect(row?.errorCode).toBe("client_closed");
    expect(row?.inputTokens).toBeGreaterThan(1000);
    expect(row?.costEur).toBeGreaterThan(0);
  });
  it("mid-stream is charged for all the text that streamed, also when the reply is too long to store", async () => {
    const provider = new ScriptedProvider();
    const chunk = "Dit is een lange zin zonder persoonsgegevens. ";
    provider.streamImpl = async function* (call) {
      for (let i = 0; i < 100; i++) yield { type: "text", text: chunk };
      await hang(call.signal);
    };
    // 4,600 characters streamed, more than max_input_chars, so the reply is not stored in the audit log.
    const gw = await gatewayWith(provider, { store: true, config: { privacy: { max_input_chars: 1000 } } });
    const res = await post(gw.url, gw.key, bodyFor("openai", "s", "Vat samen.", true));
    const reader = res.body!.getReader();
    let received = 0;
    while (received < chunk.length * 100) received += ((await reader.read()).value ?? new Uint8Array()).length;
    await reader.cancel();
    await settle();
    const [row] = gw.store!.recentRequests(1);
    expect(row?.errorCode).toBe("client_closed");
    expect(row?.redactedResponse).toContain("not stored");
    expect(row?.outputTokens).toBeGreaterThanOrEqual(estimateTokens(chunk.repeat(100)));
  });
});

describe("very long input", () => {
  it("is refused before redaction when it is longer than privacy.max_input_chars", async () => {
    const provider = new ScriptedProvider();
    const gw = await gatewayWith(provider, { config: { privacy: { max_input_chars: 1000 } } });
    const res = await post(gw.url, gw.key, bodyFor("openai", "s", "Jan Jansen ".repeat(200), false));
    expect(res.status).toBe(413);
    const body = (await res.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe("request_too_large");
    expect(body.error.message).not.toContain("Jan");
    expect(provider.calls).toBe(0);
    const record = (gw.hooks as MemoryHooks).records[0];
    expect(record?.errorCode).toBe("request_too_large");
    expect(record?.redactedMessages).toBeUndefined();
  });

  it("is measured after normalization, so characters that expand cannot slip past the limit", async () => {
    const provider = new ScriptedProvider();
    const gw = await gatewayWith(provider, { config: { privacy: { max_input_chars: 1000 } } });
    // U+FDFA is one character that NFKC expands to 18.
    const res = await post(gw.url, gw.key, bodyFor("openai", "s", "ﷺ".repeat(100), false));
    expect(res.status).toBe(413);
    expect(provider.calls).toBe(0);
  });

  it("defaults to a limit of 100,000 characters", () => {
    expect(configFor([{ type: "ollama", url: "http://x" }]).privacy.maxInputChars).toBe(100_000);
  });

  it("is not checked for a client that is over budget: the budget check comes first", async () => {
    const hooks = new MemoryHooks();
    const { GatewayError } = await import("../src/errors.ts");
    hooks.budgetError = new GatewayError(402, "budget_exceeded", "Budget used up.");
    const upstream = await startEchoUpstream("ollama");
    cleanups.push(() => upstream.close());
    const gw = await startGateway(configFor([{ type: "ollama", url: upstream.url }]), hooks);
    cleanups.push(() => gw.close());
    const res = await send(gw.url, "openai", bodyFor("openai", "s", "Sanne de Vries, BSN 111222333", false));
    expect(res.status).toBe(402);
    expect(hooks.records[0]?.piiCounts).toEqual({});
    expect(hooks.records[0]?.redactedMessages).toBeUndefined();
  });

  // Not cut: a cut could split an IBAN in two and leave an undetectable raw fragment in the log.
  it("from the provider is not stored in the audit log when it is over the same limit", async () => {
    const provider = new ScriptedProvider();
    provider.completeImpl = async () => ({ text: "Jan Jansen zegt hallo. ".repeat(100), finishReason: "stop", usage: { inputTokens: 1, outputTokens: 1, estimated: false } });
    const gw = await gatewayWith(provider, { config: { privacy: { max_input_chars: 1000 } } });
    const res = await post(gw.url, gw.key, bodyFor("openai", "s", "hoi", false));
    expect(res.status).toBe(200);
    const stored = (gw.hooks as MemoryHooks).records[0]?.redactedResponse ?? "";
    expect(stored).toBe("[not stored: the reply was longer than 1000 characters]");
  });
});

describe("a streaming client that stops reading", () => {
  it("is disconnected after the write timeout, and the request is still recorded", async () => {
    const provider = new ScriptedProvider();
    provider.streamImpl = async function* (call) {
      while (!call.signal.aborted) {
        yield { type: "text", text: "x".repeat(64 * 1024) };
        await new Promise((r) => setImmediate(r));
      }
    };
    const warnings: string[] = [];
    const onWarning = (w: Error) => warnings.push(w.name);
    process.on("warning", onWarning);
    cleanups.push(() => void process.off("warning", onWarning));

    const gw = await gatewayWith(provider, { streamWriteTimeoutMs: 300 });
    const socket = connect(gw.port, "127.0.0.1");
    cleanups.push(() => void socket.destroy());
    const body = JSON.stringify(bodyFor("openai", "s", "hoi", true));
    socket.write(
      `POST /v1/chat/completions HTTP/1.1\r\nhost: x\r\ncontent-type: application/json\r\nauthorization: Bearer ${gw.key}\r\ncontent-length: ${Buffer.byteLength(body)}\r\n\r\n${body}`,
    );
    socket.pause(); // stop reading: the server's write buffer fills up

    const deadline = Date.now() + 5000;
    while ((gw.hooks as MemoryHooks).records.length === 0 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
    expect((gw.hooks as MemoryHooks).records[0]?.errorCode).toBe("client_closed");
    expect(warnings).not.toContain("MaxListenersExceededWarning");
  });
});

describe("unauthenticated requests", () => {
  it("are refused before the body is parsed", async () => {
    const gw = await gatewayWith(new ScriptedProvider());
    const res = await fetch(`${gw.url}/v1/chat/completions`, { method: "POST", headers: { "content-type": "application/json" }, body: "{not json" });
    expect(res.status).toBe(401);
  });
});

describe("database folder", () => {
  it("leaves a folder that already existed alone, while the files stay private", () => {
    const dir = mkdtempSync(join(tmpdir(), "pw-perm-"));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const data = join(dir, "data");
    mkdirSync(data, { mode: 0o755 });
    const store = new Store({ path: join(data, "pw.db"), config: configFor([{ type: "ollama", url: "http://127.0.0.1:1" }]) });
    store.createKey({ clientId: "acme", projectId: "bot", name: "x" });
    for (const f of ["pw.db", "pw.db-wal", "pw.db-shm"]) expect((statSync(join(data, f)).mode & 0o077).toString(8)).toBe("0");
    expect((statSync(data).mode & 0o777).toString(8)).toBe("755");
    store.close();
  });

  it("creates a missing folder private to the owner", () => {
    const dir = mkdtempSync(join(tmpdir(), "pw-perm-"));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const store = new Store({ path: join(dir, "new", "deeper", "pw.db"), config: configFor([{ type: "ollama", url: "http://127.0.0.1:1" }]) });
    expect((statSync(join(dir, "new")).mode & 0o077).toString(8)).toBe("0");
    expect((statSync(join(dir, "new", "deeper")).mode & 0o077).toString(8)).toBe("0");
    store.close();
  });

  it("empties the WAL file after purging old requests, so deleted rows do not linger there", () => {
    const dir = mkdtempSync(join(tmpdir(), "pw-wal-"));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const path = join(dir, "pw.db");
    const store = new Store({ path, config: configFor([{ type: "ollama", url: "http://127.0.0.1:1" }]) });
    store.createKey({ clientId: "acme", projectId: "bot", name: "x" });
    store.purgeExpired();
    expect(existsSync(`${path}-wal`) ? statSync(`${path}-wal`).size : 0).toBe(0);
    store.close();
  });
});

/**
 * One chat request, from the app's bytes to the provider and back.
 *
 *   authenticate + rate limit (before the body is parsed) -> parse -> length check -> budget check
 *   -> REDACT -> provider (with failover)
 *   -> RESTORE -> reply to the app -> record usage + redacted audit row
 *
 * The provider only ever sees the redacted request. The real values live in the
 * RequestRedactor's memory for the length of this function and nowhere else.
 */
import { randomBytes } from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { Config } from "./config.ts";
import { GatewayError } from "./errors.ts";
import * as anthropic from "./formats/anthropic.ts";
import * as openai from "./formats/openai.ts";
import type { Caller, GatewayHooks, RequestRecord } from "./hooks.ts";
import { normalizeRequest } from "./privacy/normalize.ts";
import { RequestRedactor, type PiiCounts } from "./privacy/redactor.ts";
import type { RateLimiter } from "./rate-limit.ts";
import { estimateTokens } from "./providers/http.ts";
import { ProviderError } from "./providers/types.ts";
import type { Attempt, Route, Router } from "./router.ts";
import type { ChatRequest, FinishReason, StreamEvent, Usage } from "./types.ts";

export type Endpoint = "openai" | "anthropic";

export interface PipelineDeps {
  config: Config;
  hooks: GatewayHooks;
  router: Router;
  rateLimiter: RateLimiter;
  /** How long a stream may wait for the app to read before the connection is closed. */
  streamWriteTimeoutMs: number;
}

/** The API key from `Authorization: Bearer` (OpenAI SDK, current Anthropic SDK) or `x-api-key` (older Anthropic SDKs). */
export function presentedKey(req: FastifyRequest): string | undefined {
  const auth = req.headers.authorization;
  if (typeof auth === "string" && /^Bearer\s+/i.test(auth)) return auth.replace(/^Bearer\s+/i, "").trim();
  const key = req.headers["x-api-key"];
  return typeof key === "string" ? key.trim() : undefined;
}

export async function authenticateAndLimit(deps: PipelineDeps, req: FastifyRequest): Promise<Caller> {
  const caller = await deps.hooks.authenticate(presentedKey(req));
  const wait = deps.rateLimiter.take(caller.keyId);
  if (wait > 0) throw Object.assign(new GatewayError(429, "rate_limited", "Too many requests for this API key. Slow down and try again."), { retryAfter: wait });
  return caller;
}

/**
 * `caller` comes from an onRequest hook, so a request without a valid key is refused
 * before its body is even parsed. Such requests appear only in the server log (status 401).
 */
export async function handleChat(deps: PipelineDeps, endpoint: Endpoint, caller: Caller, req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const started = performance.now();
  const startedAt = Date.now();
  const id = randomBytes(12).toString("hex");
  reply.header("x-poortwachter-request-id", id);

  // From here on every request is recorded in the audit log, refusals included.
  const record: RequestRecord = {
    id,
    startedAt,
    caller,
    endpoint,
    modelRequested: "(unknown)",
    stream: false,
    route: undefined,
    attempts: [],
    httpStatus: 200,
    errorCode: undefined,
    latencyMs: 0,
    usage: undefined,
    piiCounts: {},
    redactedMessages: undefined,
    redactedResponse: undefined,
  };

  try {
    const parsed = endpoint === "openai" ? openai.parseRequest(req.body) : anthropic.parseRequest(req.body);
    // Measure and check the text as it will be sent: NFKC can make text longer (U+FDFA becomes 18 characters).
    const chat = normalizeRequest(parsed.chat);
    record.stream = chat.stream;
    // An unconfigured model name is free text from the app and could itself be personal data: never store it.
    if (!deps.router.has(chat.model)) throw new GatewayError(404, "model_not_found", "The requested model is not configured on this gateway.");
    record.modelRequested = chat.model;

    // Checking for personal data gets slow on huge input, so refuse it before doing any work.
    const limit = deps.config.privacy.maxInputChars;
    if (inputLength(chat) > limit) {
      throw new GatewayError(413, "request_too_large", `The messages are longer than this gateway checks for personal data (at most ${limit} characters per request).`);
    }
    // The budget check needs no content, so a client over budget costs no redaction work either.
    const budget = await deps.hooks.checkBudget(caller);
    if (budget.warning) reply.header("x-poortwachter-budget-warning", budget.warning);

    const redactor = new RequestRedactor({ language: deps.config.privacy.placeholderLanguage });
    const { request: redacted, counts } = redactor.redact(chat);
    record.piiCounts = counts;
    record.redactedMessages = redacted.messages;
    reply.header("x-poortwachter-redactions", summarise(counts));

    // Cancel the provider call if the app goes away.
    const abort = new AbortController();
    reply.raw.on("close", () => {
      if (!reply.raw.writableFinished) abort.abort();
    });

    if (chat.stream) await streamReply(deps, endpoint, parsed, redacted, redactor, record, reply, abort.signal, id);
    else await jsonReply(deps, endpoint, redacted, redactor, record, reply, abort.signal, id);
  } catch (err) {
    record.httpStatus = err instanceof GatewayError ? err.status : 500;
    record.errorCode = err instanceof GatewayError ? err.code : "internal_error";
    const attempts = (err as { attempts?: Attempt[] }).attempts;
    if (attempts) record.attempts = attempts;
    // A call the app cancelled was already sent: the provider may bill it, so the client pays its estimate.
    const route = (err as { route?: Route }).route;
    if (route && !record.route) record.route = route;
    throw err;
  } finally {
    record.latencyMs = Math.round(performance.now() - started);
    try {
      await deps.hooks.record(record);
    } catch (err) {
      // The app already has its answer (or its error); a failed audit write must not change that.
      // Only the error type is logged: its message could quote what was being written.
      req.log.error({ code: "audit_write_failed", cause: err instanceof Error ? err.name : typeof err }, "audit write failed");
    }
  }
}

async function jsonReply(
  deps: PipelineDeps,
  endpoint: Endpoint,
  redacted: ChatRequest,
  redactor: RequestRedactor,
  record: RequestRecord,
  reply: FastifyReply,
  signal: AbortSignal,
  id: string,
): Promise<void> {
  const { result, route, attempts } = await deps.router.complete(redacted.model, redacted, signal);
  record.route = route;
  record.attempts = attempts;
  record.usage = result.usage;
  record.redactedResponse = forLog(redactor, result.text, deps.config.privacy.maxInputChars);
  const restored = { ...result, text: redactor.restore(result.text) };
  const body =
    endpoint === "openai"
      ? openai.renderCompletion({ id: `chatcmpl-${id}`, created: Math.floor(Date.now() / 1000), model: redacted.model }, restored)
      : anthropic.renderMessage({ id: `msg_${id}`, model: redacted.model }, restored);
  await reply.code(200).send(body);
}

async function streamReply(
  deps: PipelineDeps,
  endpoint: Endpoint,
  parsed: openai.OpenAIRequest | anthropic.AnthropicRequest,
  redacted: ChatRequest,
  redactor: RequestRedactor,
  record: RequestRecord,
  reply: FastifyReply,
  signal: AbortSignal,
  id: string,
): Promise<void> {
  // Open the stream first: failover can only happen before anything is sent.
  const { events, route, attempts } = await deps.router.stream(redacted.model, redacted, signal);
  record.route = route;
  record.attempts = attempts;

  const writer =
    endpoint === "openai"
      ? new openai.StreamWriter({ id: `chatcmpl-${id}`, created: Math.floor(Date.now() / 1000), model: redacted.model }, "includeUsage" in parsed && parsed.includeUsage)
      : new anthropic.StreamWriter({ id: `msg_${id}`, model: redacted.model });

  reply.hijack();
  const res = reply.raw;
  res.writeHead(200, {
    ...(reply.getHeaders() as Record<string, string>),
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache",
    connection: "keep-alive",
    "x-accel-buffering": "no",
  });
  // Respect backpressure, but never wait forever on an app that stopped reading.
  const write = async (text: string) => {
    if (text === "" || res.destroyed) return;
    if (res.write(text)) return;
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        res.off("drain", done).off("close", done);
        resolve();
      };
      const timer = setTimeout(() => {
        res.destroy(); // fires "close", which cancels the provider call
        done();
      }, deps.streamWriteTimeoutMs);
      res.on("drain", done).on("close", done);
    });
  };

  const log = reply.log;
  const restorer = redactor.streamRestorer();
  let providerText = "";
  let finish: { reason: FinishReason; usage: Usage } | undefined;
  try {
    await write(writer instanceof anthropic.StreamWriter ? writer.start(0) : writer.start());
    for await (const event of events as AsyncIterable<StreamEvent>) {
      if (event.type === "text") {
        providerText += event.text;
        await write(writer.text(restorer.push(event.text)));
      } else {
        finish = { reason: event.finishReason, usage: event.usage };
      }
    }
    if (signal.aborted) throw new GatewayError(499, "client_closed", "The request was cancelled.");
    await write(writer.text(restorer.flush()));
    // Without a final event the provider reported no usage: the finally block below estimates it.
    if (finish) record.usage = finish.usage;
    const usage = finish?.usage ?? { inputTokens: 0, outputTokens: estimateTokens(providerText), estimated: true };
    await write(writer.finish(finish?.reason ?? "stop", usage));
  } catch (err) {
    // The stream broke after it started. Tell the app in its own format; keep what was received for the log.
    if (!(err instanceof ProviderError) && !signal.aborted) {
      log.error({ code: "stream_failed", cause: err instanceof Error ? err.name : typeof err }, "unexpected error while streaming");
    }
    record.httpStatus = signal.aborted ? 499 : 502;
    record.errorCode = signal.aborted ? "client_closed" : "provider_error";
    await write(writer.error(new GatewayError(502, "provider_error", "The provider stopped in the middle of the answer.")));
  } finally {
    // No usage from the provider (the stream broke or the app left): estimate it from what was
    // actually sent and streamed, not from the stored reply, which may be left out when too long.
    record.usage ??= {
      inputTokens: estimateTokens(redacted.messages.map((m) => m.content).join("\n")),
      outputTokens: estimateTokens(providerText),
      estimated: true,
    };
    record.redactedResponse = forLog(redactor, providerText, deps.config.privacy.maxInputChars);
    res.end();
  }
}

const inputLength = (chat: ChatRequest): number =>
  chat.messages.reduce((n, m) => n + m.content.length, 0) + (chat.stop ?? []).reduce((n, s) => n + s.length, 0);

/**
 * The provider's reply as stored in the audit log. A reply over the limit is left out
 * rather than cut: a cut could split a value (half an IBAN) so the detector misses it.
 */
function forLog(redactor: RequestRedactor, text: string, limit: number): string {
  if (text.length > limit) return `[not stored: the reply was longer than ${limit} characters]`;
  return redactor.maskForLog(text);
}

function summarise(counts: PiiCounts): string {
  const parts = Object.entries(counts).map(([type, n]) => `${type}=${n}`);
  return parts.length > 0 ? parts.join(",") : "none";
}

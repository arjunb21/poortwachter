/**
 * The HTTP server: routes, size limit, error handling and logging.
 *
 * Privacy rules enforced here:
 * - Logs hold method, path, status and timing only: never bodies, headers,
 *   query strings or client IP addresses.
 * - Every error the client sees is a fixed message from this gateway. Parser
 *   errors (which can quote the body) and unexpected exceptions are replaced.
 */
import type { Writable } from "node:stream";
import Fastify, { type FastifyError, type FastifyInstance, type FastifyRequest } from "fastify";
import type { Config } from "./config.ts";
import { GatewayError } from "./errors.ts";
import * as anthropic from "./formats/anthropic.ts";
import * as openai from "./formats/openai.ts";
import type { Caller, GatewayHooks } from "./hooks.ts";
import { authenticateAndLimit, handleChat, type PipelineDeps } from "./pipeline.ts";
import { createProvider } from "./providers/index.ts";
import type { Provider } from "./providers/types.ts";
import { RateLimiter } from "./rate-limit.ts";
import { Router } from "./router.ts";

export interface ServerOptions {
  config: Config;
  hooks: GatewayHooks;
  /** Where logs go (JSON lines). Default: stdout. */
  logStream?: Writable;
  /** Replace providers (tests). Default: built from the config. */
  providers?: ReadonlyMap<string, Provider>;
  /** Extra routes, e.g. the dashboard. */
  register?: (app: FastifyInstance) => void | Promise<void>;
  /** How long a stream may wait for a slow app to read (tests). Default: 30 s. */
  streamWriteTimeoutMs?: number;
}

export async function buildServer(options: ServerOptions): Promise<FastifyInstance> {
  const { config, hooks } = options;
  const providers = options.providers ?? new Map(Object.entries(config.providers).map(([name, p]) => [name, createProvider(name, p)]));
  const deps: PipelineDeps = {
    config,
    hooks,
    router: new Router(config.models, providers, { cooldownMs: 30_000 }),
    rateLimiter: new RateLimiter(config.rateLimit.requestsPerMinute),
    streamWriteTimeoutMs: options.streamWriteTimeoutMs ?? 30_000,
  };

  const app = Fastify({
    bodyLimit: config.server.bodyLimitBytes,
    trustProxy: config.server.trustProxy,
    // The whole request must arrive within a minute: a client trickling bytes cannot hold a connection open.
    requestTimeout: 60_000,
    logger: {
      level: "info",
      ...(options.logStream ? { stream: options.logStream } : {}),
      redact: { paths: ["req.headers", "req.body", "body", "headers"], remove: true },
      serializers: {
        // Method and route only: no raw path, query string, headers, host or client address.
        // The matched route pattern, never the raw path: a path is free text and could hold personal data.
        req: (req) => ({ method: req.method, url: req.routeOptions.url ?? "(unmatched)" }),
        res: (res) => ({ statusCode: res.statusCode }),
        // Error messages and stacks can quote request content, so they are never logged.
        err: (err) => ({ type: err.name, code: err.code, message: "(omitted)", stack: "" }),
      },
    },
  });

  app.setErrorHandler((error: FastifyError, req, reply) => {
    const err = toGatewayError(error);
    if (err.status >= 500) req.log.error({ code: err.code, cause: error.name }, "request failed");
    const retryAfter = (error as { retryAfter?: number }).retryAfter;
    if (retryAfter) void reply.header("retry-after", String(retryAfter));
    // Tell the SDKs not to retry errors that retrying cannot fix.
    if (err.status === 402 || err.status === 400 || err.status === 404 || err.status === 413) void reply.header("x-should-retry", "false");
    const body = isAnthropicPath(req) ? anthropic.renderError(err) : openai.renderError(err);
    void reply.code(err.status).type("application/json").send(body);
  });

  app.setNotFoundHandler((req, reply) => {
    const err = new GatewayError(404, "invalid_request", "This endpoint does not exist on Poortwachter.");
    void reply.code(404).send(isAnthropicPath(req) ? anthropic.renderError(err) : openai.renderError(err));
  });

  app.get("/healthz", async () => ({ status: "ok" }));

  app.get("/v1/models", async (req) => {
    await authenticateAndLimit(deps, req);
    return {
      object: "list",
      data: deps.router.modelNames().map((id) => ({ id, object: "model", created: 0, owned_by: "poortwachter" })),
    };
  });

  // Authenticate in onRequest, before the body is read and parsed: without a valid key, no work is done.
  const callers = new WeakMap<FastifyRequest, Caller>();
  const authenticate = async (req: FastifyRequest) => {
    callers.set(req, await authenticateAndLimit(deps, req));
  };
  const callerOf = (req: FastifyRequest): Caller => {
    const caller = callers.get(req);
    if (!caller) throw new GatewayError(401, "invalid_api_key", "Invalid or missing API key.");
    return caller;
  };
  app.post("/v1/chat/completions", { onRequest: authenticate }, (req, reply) => handleChat(deps, "openai", callerOf(req), req, reply));
  app.post("/v1/messages", { onRequest: authenticate }, (req, reply) => handleChat(deps, "anthropic", callerOf(req), req, reply));

  if (options.register) await options.register(app);
  return app;
}

const isAnthropicPath = (req: FastifyRequest) => req.url.startsWith("/v1/messages");

/** Map any error to one with a fixed, safe message. */
function toGatewayError(error: FastifyError): GatewayError {
  if (error instanceof GatewayError) return error;
  switch (error.code) {
    case "FST_ERR_CTP_BODY_TOO_LARGE":
      return new GatewayError(413, "request_too_large", "The request is larger than this gateway accepts.");
    case "FST_ERR_CTP_INVALID_MEDIA_TYPE":
      return new GatewayError(415, "invalid_request", "Send the request body as application/json.");
    case "FST_ERR_CTP_EMPTY_JSON_BODY":
      return new GatewayError(400, "invalid_request", "The request body is empty.");
    case "FST_ERR_CTP_INVALID_JSON_BODY":
    case "FST_ERR_CTP_INVALID_CONTENT_LENGTH":
      return new GatewayError(400, "invalid_request", "The request body is not valid JSON.");
  }
  if (error instanceof SyntaxError || error.statusCode === 400) return new GatewayError(400, "invalid_request", "The request body is not valid JSON.");
  return new GatewayError(500, "internal_error", "Something went wrong inside the gateway.");
}

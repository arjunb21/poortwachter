/**
 * The admin dashboard: a static page plus two JSON endpoints, all under /dashboard.
 *
 * - The page and its assets hold no data, so they are served without a token.
 *   Every number comes from /dashboard/api/*, which needs the admin token.
 * - The token is compared in constant time (on SHA-256 digests, so lengths match).
 *   After 10 wrong tokens in a minute from one client address (IPv6: one /64), further
 *   tries get 429. Behind a reverse proxy, server.trust_proxy must list it, or all clients
 *   share the proxy's address.
 * - Assets are read into memory at start-up and served from that list only, so
 *   no request path ever reaches the file system.
 * - A strict Content Security Policy allows only this server's own script,
 *   style, font and API: no inline code, no third parties.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { extname, join, relative } from "node:path";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Config } from "../config.ts";
import { GatewayError } from "../errors.ts";
import { RateLimiter, clientKey } from "../rate-limit.ts";
import { monthOf, type Store } from "../storage/store.ts";
import { buildOverview } from "./data.ts";

export interface DashboardOptions {
  store: Store;
  config: Config;
  adminToken: string;
  /** The data is the synthetic demo seed (`npm run demo`): the page labels it as such. */
  demo?: boolean;
}

const PUBLIC_DIR = join(import.meta.dirname, "public");

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".woff2": "font/woff2",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
};

const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "font-src 'self'",
  "img-src 'self'",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Every file under public/, keyed by its path relative to public/ ("app.js", "fonts/x.woff2"). */
function loadAssets(): Map<string, { body: Buffer; type: string }> {
  const assets = new Map<string, { body: Buffer; type: string }>();
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else {
        const type = TYPES[extname(entry.name)];
        if (type) assets.set(relative(PUBLIC_DIR, path).split("\\").join("/"), { body: readFileSync(path), type });
      }
    }
  };
  walk(PUBLIC_DIR);
  return assets;
}

const digest = (s: string) => createHash("sha256").update(s, "utf8").digest();

export function registerDashboard(app: FastifyInstance, options: DashboardOptions): void {
  const { store, config } = options;
  const assets = loadAssets();
  const expected = digest(options.adminToken);
  const failures = new RateLimiter(10);

  const securityHeaders = (reply: FastifyReply) =>
    reply
      .header("content-security-policy", CSP)
      .header("x-content-type-options", "nosniff")
      .header("referrer-policy", "no-referrer")
      .header("x-frame-options", "DENY")
      .header("cross-origin-opener-policy", "same-origin");

  const requireAdmin = async (req: FastifyRequest, reply: FastifyReply) => {
    securityHeaders(reply).header("cache-control", "no-store");
    const ip = clientKey(req.ip);
    const wait = failures.peek(ip);
    if (wait > 0) throw Object.assign(new GatewayError(429, "rate_limited", "Too many wrong admin tokens. Wait a minute and try again."), { retryAfter: wait });
    const auth = req.headers.authorization;
    const token = typeof auth === "string" && /^Bearer\s+/i.test(auth) ? auth.replace(/^Bearer\s+/i, "").trim() : "";
    if (token === "" || !timingSafeEqual(digest(token), expected)) {
      failures.take(ip);
      throw new GatewayError(401, "invalid_api_key", "Invalid or missing admin token.");
    }
  };

  app.get("/dashboard", (_req, reply) => reply.redirect("/dashboard/", 302));

  app.get("/dashboard/", (_req, reply) => {
    const page = assets.get("index.html");
    if (!page) throw new GatewayError(500, "internal_error", "The dashboard page is missing.");
    return securityHeaders(reply).header("cache-control", "no-cache").type(page.type).send(page.body);
  });

  app.get<{ Params: { "*": string } }>("/dashboard/assets/*", (req, reply) => {
    const asset = req.params["*"] === "index.html" ? undefined : assets.get(req.params["*"]);
    if (!asset) throw new GatewayError(404, "invalid_request", "This file does not exist.");
    return securityHeaders(reply).header("cache-control", "no-cache").type(asset.type).send(asset.body);
  });

  app.get<{ Querystring: { month?: string } }>("/dashboard/api/overview", { onRequest: requireAdmin }, async (req) => {
    const month = req.query.month ?? monthOf(Date.now());
    if (!MONTH.test(month)) throw new GatewayError(400, "invalid_request", "month must look like 2026-12.");
    return { ...buildOverview(store, config, month, Date.now()), demo: options.demo === true };
  });

  app.get<{ Querystring: { limit?: string } }>("/dashboard/api/requests", { onRequest: requireAdmin }, async (req) => {
    const raw = req.query.limit ?? "50";
    if (!/^\d{1,3}$/.test(raw)) throw new GatewayError(400, "invalid_request", "limit must be a number from 1 to 200.");
    const limit = Math.min(Math.max(Number(raw), 1), 200);
    return { requests: store.recentRequests(limit) };
  });
}

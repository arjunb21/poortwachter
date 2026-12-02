/**
 * SQLite storage (Node's built-in `node:sqlite`, no native add-on to compile):
 * virtual keys, usage and cost, budgets, and the audit log.
 *
 * What is stored, and what never is:
 * - Virtual keys: only a SHA-256 hash and a short display prefix, never the key.
 * - Audit log: metadata, plus the request and reply *as the provider saw them*
 *   (placeholders, never real values). Can be switched to metadata only.
 * - Usage and personal-data counts are also kept as monthly totals, which hold
 *   no content at all and survive the retention purge, so budgets keep working.
 *
 * Money is stored in whole micro-euros (integers), so totals never drift.
 */
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync, type StatementSync } from "node:sqlite";
import type { Config } from "../config.ts";
import { budgetLevel, percentUsed } from "../budget.ts";
import { GatewayError } from "../errors.ts";
import type { BudgetStatus, Caller, GatewayHooks, RequestRecord } from "../hooks.ts";
import type { PiiCounts } from "../privacy/redactor.ts";
import { estimateTokens } from "../providers/http.ts";
import type { ChatMessage, Usage } from "../types.ts";

const SCHEMA_VERSION = 1;
const DAY_MS = 86_400_000;

export interface KeyInfo {
  id: string;
  clientId: string;
  projectId: string;
  name: string;
  prefix: string;
  createdAt: number;
  lastUsedAt: number | null;
  revokedAt: number | null;
}

export interface AuditRow {
  id: string;
  ts: number;
  clientId: string;
  projectId: string;
  endpoint: string;
  modelRequested: string;
  provider: string | null;
  providerModel: string | null;
  stream: boolean;
  httpStatus: number;
  errorCode: string | null;
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
  usageEstimated: boolean;
  costEur: number;
  attempts: { provider: string; model: string; error?: string }[];
  piiCounts: PiiCounts;
  redactedMessages: ChatMessage[] | null;
  redactedResponse: string | null;
}

export interface StoreOptions {
  path: string;
  config: Config;
  now?: () => number;
}

export const monthOf = (ms: number): string => new Date(ms).toISOString().slice(0, 7);
const hashKey = (key: string): string => createHash("sha256").update(key, "utf8").digest("hex");

export class Store implements GatewayHooks {
  readonly db: DatabaseSync;
  /** Prepared once, reused on every request. */
  readonly #statements = new Map<string, StatementSync>();
  readonly #config: Config;
  readonly #now: () => number;
  readonly #prices: Map<string, { input: number; output: number }>;

  constructor(options: StoreOptions) {
    this.#config = options.config;
    this.#now = options.now ?? Date.now;
    this.#prices = new Map(options.config.prices.models.map((p) => [`${p.provider}\u0000${p.model}`, { input: p.inputPerMillion, output: p.outputPerMillion }]));
    if (options.path !== ":memory:") {
      // A folder the gateway creates is private. An existing folder is left alone (it may be the
      // working directory or /tmp); the files in it are private anyway, because SQLite gives the
      // -wal and -shm files the database file's mode, set to 0600 below.
      mkdirSync(dirname(options.path), { recursive: true, mode: 0o700 });
    }
    this.db = new DatabaseSync(options.path);
    if (options.path !== ":memory:") chmodSync(options.path, 0o600);
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA secure_delete = ON; PRAGMA foreign_keys = ON;");
    this.#migrate();
  }

  close(): void {
    this.db.close();
  }

  #migrate(): void {
    const { user_version: version } = this.#sql("PRAGMA user_version").get() as { user_version: number };
    if (version >= SCHEMA_VERSION) return;
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS api_keys (
        id TEXT PRIMARY KEY,
        key_hash TEXT NOT NULL UNIQUE,
        prefix TEXT NOT NULL,
        client_id TEXT NOT NULL,
        project_id TEXT NOT NULL,
        name TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        last_used_at INTEGER,
        revoked_at INTEGER
      );
      CREATE TABLE IF NOT EXISTS requests (
        id TEXT PRIMARY KEY,
        ts INTEGER NOT NULL,
        client_id TEXT NOT NULL,
        project_id TEXT NOT NULL,
        key_id TEXT NOT NULL,
        endpoint TEXT NOT NULL,
        model_requested TEXT NOT NULL,
        provider TEXT,
        provider_model TEXT,
        stream INTEGER NOT NULL,
        http_status INTEGER NOT NULL,
        error_code TEXT,
        latency_ms INTEGER NOT NULL,
        input_tokens INTEGER NOT NULL,
        output_tokens INTEGER NOT NULL,
        usage_estimated INTEGER NOT NULL,
        cost_micros INTEGER NOT NULL,
        attempts_json TEXT NOT NULL,
        pii_json TEXT NOT NULL,
        redacted_messages TEXT,
        redacted_response TEXT
      );
      CREATE INDEX IF NOT EXISTS requests_ts ON requests (ts);
      CREATE TABLE IF NOT EXISTS usage_monthly (
        month TEXT NOT NULL,
        client_id TEXT NOT NULL,
        project_id TEXT NOT NULL,
        provider TEXT NOT NULL,
        model TEXT NOT NULL,
        requests INTEGER NOT NULL,
        errors INTEGER NOT NULL,
        input_tokens INTEGER NOT NULL,
        output_tokens INTEGER NOT NULL,
        cost_micros INTEGER NOT NULL,
        PRIMARY KEY (month, client_id, project_id, provider, model)
      );
      CREATE TABLE IF NOT EXISTS pii_monthly (
        month TEXT NOT NULL,
        client_id TEXT NOT NULL,
        project_id TEXT NOT NULL,
        type TEXT NOT NULL,
        count INTEGER NOT NULL,
        PRIMARY KEY (month, client_id, project_id, type)
      );
      PRAGMA user_version = ${SCHEMA_VERSION};
    `);
  }

  // ---------- virtual keys ----------

  createKey(input: { clientId: string; projectId: string; name: string }): { id: string; key: string } {
    const client = this.#config.clients.find((c) => c.id === input.clientId);
    if (!client) throw new Error(`Client "${input.clientId}" is not in the config.`);
    if (!client.projects.some((p) => p.id === input.projectId)) throw new Error(`Project "${input.projectId}" is not in client "${input.clientId}".`);
    const key = `pwk_${randomBytes(32).toString("base64url")}`;
    const id = `key_${randomBytes(6).toString("hex")}`;
    this
      .#sql("INSERT INTO api_keys (id, key_hash, prefix, client_id, project_id, name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(id, hashKey(key), key.slice(0, 10), input.clientId, input.projectId, input.name.slice(0, 100), this.#now());
    return { id, key };
  }

  revokeKey(id: string): boolean {
    return Number(this.#sql("UPDATE api_keys SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL").run(this.#now(), id).changes) > 0;
  }

  listKeys(): KeyInfo[] {
    return (this.#sql("SELECT * FROM api_keys ORDER BY created_at").all() as Record<string, unknown>[]).map((r) => ({
      id: r.id as string,
      clientId: r.client_id as string,
      projectId: r.project_id as string,
      name: r.name as string,
      prefix: r.prefix as string,
      createdAt: r.created_at as number,
      lastUsedAt: (r.last_used_at as number | null) ?? null,
      revokedAt: (r.revoked_at as number | null) ?? null,
    }));
  }

  /**
   * Keys are 256-bit random values, so a plain SHA-256 hash is enough: there is
   * nothing to brute-force, unlike a password. Looking the hash up by index
   * leaks nothing useful through timing.
   */
  authenticate(key: string | undefined): Caller {
    const invalid = () => new GatewayError(401, "invalid_api_key", "Invalid or missing API key.");
    if (!key || !key.startsWith("pwk_") || key.length > 100) throw invalid();
    const row = this.#sql("SELECT id, client_id, project_id FROM api_keys WHERE key_hash = ? AND revoked_at IS NULL").get(hashKey(key)) as
      | { id: string; client_id: string; project_id: string }
      | undefined;
    if (!row) throw invalid();
    const client = this.#config.clients.find((c) => c.id === row.client_id);
    if (!client?.projects.some((p) => p.id === row.project_id)) throw invalid();
    this.#sql("UPDATE api_keys SET last_used_at = ? WHERE id = ?").run(this.#now(), row.id);
    return { keyId: row.id, clientId: row.client_id, projectId: row.project_id };
  }

  // ---------- budgets ----------

  checkBudget(caller: Caller): BudgetStatus {
    const month = monthOf(this.#now());
    const client = this.#config.clients.find((c) => c.id === caller.clientId);
    if (!client) throw new GatewayError(401, "invalid_api_key", "Invalid or missing API key.");
    const project = client.projects.find((p) => p.id === caller.projectId);
    const checks = [{ label: `client ${client.id}`, budget: client.budget, micros: this.spendMicros(client.id, month) }];
    if (project?.budget) checks.push({ label: `project ${project.id}`, budget: project.budget, micros: this.spendMicros(client.id, month, project.id) });

    const cur = this.#config.prices.currency;
    const money = (n: number) => `${cur} ${n.toFixed(2)}`;
    for (const c of checks) {
      if (budgetLevel(c.micros, c.budget) === "exceeded") {
        throw new GatewayError(
          402,
          "budget_exceeded",
          `The monthly budget for ${c.label} is used up (${money(c.micros / 1_000_000)} of ${money(c.budget.monthly)}). It resets on the 1st (UTC).`,
        );
      }
    }
    const warnings = checks
      .filter((c) => budgetLevel(c.micros, c.budget) === "warning")
      .map((c) => {
        const who = c.label.charAt(0).toUpperCase() + c.label.slice(1);
        return `${who} has used ${percentUsed(c.micros, c.budget)}% of its monthly budget (${money(c.micros / 1_000_000)} of ${money(c.budget.monthly)}).`;
      });
    return warnings.length > 0 ? { warning: warnings.join(" ") } : {};
  }

  /** Spend in currency units for a client (or one of its projects) in a month "YYYY-MM". */
  spend(clientId: string, month: string, projectId?: string): number {
    return this.spendMicros(clientId, month, projectId) / 1_000_000;
  }

  /** Spend in whole micro-units, the unit budgets are checked in. */
  spendMicros(clientId: string, month: string, projectId?: string): number {
    const row = (
      projectId === undefined
        ? this.#sql("SELECT COALESCE(SUM(cost_micros), 0) AS micros FROM usage_monthly WHERE month = ? AND client_id = ?").get(month, clientId)
        : this.#sql("SELECT COALESCE(SUM(cost_micros), 0) AS micros FROM usage_monthly WHERE month = ? AND client_id = ? AND project_id = ?").get(month, clientId, projectId)
    ) as { micros: number };
    return Number(row.micros);
  }

  // ---------- recording ----------

  #sql(text: string): StatementSync {
    let statement = this.#statements.get(text);
    if (!statement) {
      statement = this.db.prepare(text);
      this.#statements.set(text, statement);
    }
    return statement;
  }

  record(r: RequestRecord): void {
    const usage = r.usage ?? estimateBrokenStream(r);
    const price = r.route ? this.#prices.get(`${r.route.provider}\u0000${r.route.model}`) : undefined;
    // Price is per million tokens, so tokens x price is exactly the cost in micro-units.
    const costMicros = price && usage ? Math.round(usage.inputTokens * price.input + usage.outputTokens * price.output) : 0;
    const month = monthOf(r.startedAt);
    const store = this.#config.storage.storeRedactedContent;
    const isError = r.httpStatus >= 400 ? 1 : 0;

    this.db.exec("BEGIN");
    try {
      this
        .#sql(
          `INSERT INTO requests (id, ts, client_id, project_id, key_id, endpoint, model_requested, provider, provider_model, stream,
             http_status, error_code, latency_ms, input_tokens, output_tokens, usage_estimated, cost_micros, attempts_json, pii_json,
             redacted_messages, redacted_response)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          r.id,
          r.startedAt,
          r.caller.clientId,
          r.caller.projectId,
          r.caller.keyId,
          r.endpoint,
          r.modelRequested,
          r.route?.provider ?? null,
          r.route?.model ?? null,
          r.stream ? 1 : 0,
          r.httpStatus,
          r.errorCode ?? null,
          r.latencyMs,
          usage?.inputTokens ?? 0,
          usage?.outputTokens ?? 0,
          usage?.estimated ? 1 : 0,
          costMicros,
          JSON.stringify(r.attempts),
          JSON.stringify(r.piiCounts),
          store && r.redactedMessages ? JSON.stringify(r.redactedMessages) : null,
          store && r.redactedResponse !== undefined ? r.redactedResponse : null,
        );
      this
        .#sql(
          `INSERT INTO usage_monthly (month, client_id, project_id, provider, model, requests, errors, input_tokens, output_tokens, cost_micros)
           VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
           ON CONFLICT (month, client_id, project_id, provider, model) DO UPDATE SET
             requests = requests + 1, errors = errors + excluded.errors, input_tokens = input_tokens + excluded.input_tokens,
             output_tokens = output_tokens + excluded.output_tokens, cost_micros = cost_micros + excluded.cost_micros`,
        )
        .run(month, r.caller.clientId, r.caller.projectId, r.route?.provider ?? "-", r.route?.model ?? "-", isError, usage?.inputTokens ?? 0, usage?.outputTokens ?? 0, costMicros);
      const pii = this.#sql(
        `INSERT INTO pii_monthly (month, client_id, project_id, type, count) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (month, client_id, project_id, type) DO UPDATE SET count = count + excluded.count`,
      );
      for (const [type, n] of Object.entries(r.piiCounts)) if (n) pii.run(month, r.caller.clientId, r.caller.projectId, type, n);
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  /** Delete audit rows past the retention period. Monthly totals are kept. Returns rows deleted. */
  purgeExpired(): number {
    const cutoff = this.#now() - this.#config.storage.retentionDays * DAY_MS;
    const deleted = Number(this.#sql("DELETE FROM requests WHERE ts < ?").run(cutoff).changes);
    // secure_delete wipes the main file, but older copies of the pages can still sit in the WAL file.
    this.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    return deleted;
  }

  // ---------- reading (dashboard) ----------

  recentRequests(limit: number): AuditRow[] {
    const rows = this.#sql("SELECT * FROM requests ORDER BY ts DESC, rowid DESC LIMIT ?").all(Math.min(Math.max(1, limit), 500)) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: r.id as string,
      ts: r.ts as number,
      clientId: r.client_id as string,
      projectId: r.project_id as string,
      endpoint: r.endpoint as string,
      modelRequested: r.model_requested as string,
      provider: (r.provider as string | null) ?? null,
      providerModel: (r.provider_model as string | null) ?? null,
      stream: r.stream === 1,
      httpStatus: r.http_status as number,
      errorCode: (r.error_code as string | null) ?? null,
      latencyMs: r.latency_ms as number,
      inputTokens: r.input_tokens as number,
      outputTokens: r.output_tokens as number,
      usageEstimated: r.usage_estimated === 1,
      costEur: (r.cost_micros as number) / 1_000_000,
      attempts: JSON.parse(r.attempts_json as string) as AuditRow["attempts"],
      piiCounts: JSON.parse(r.pii_json as string) as PiiCounts,
      redactedMessages: r.redacted_messages ? (JSON.parse(r.redacted_messages as string) as ChatMessage[]) : null,
      redactedResponse: (r.redacted_response as string | null) ?? null,
    }));
  }

  piiTotals(month: string): PiiCounts {
    const rows = this.#sql("SELECT type, SUM(count) AS n FROM pii_monthly WHERE month = ? GROUP BY type").all(month) as { type: string; n: number }[];
    return Object.fromEntries(rows.map((r) => [r.type, r.n])) as PiiCounts;
  }

  usageByProject(month: string): { clientId: string; projectId: string; requests: number; errors: number; inputTokens: number; outputTokens: number; costMicros: number; costEur: number }[] {
    const rows = this
      .#sql(
        `SELECT client_id, project_id, SUM(requests) AS requests, SUM(errors) AS errors, SUM(input_tokens) AS input_tokens,
           SUM(output_tokens) AS output_tokens, SUM(cost_micros) AS cost_micros
         FROM usage_monthly WHERE month = ? GROUP BY client_id, project_id ORDER BY client_id, project_id`,
      )
      .all(month) as Record<string, number | string>[];
    return rows.map((r) => ({
      clientId: r.client_id as string,
      projectId: r.project_id as string,
      requests: Number(r.requests),
      errors: Number(r.errors),
      inputTokens: Number(r.input_tokens),
      outputTokens: Number(r.output_tokens),
      costMicros: Number(r.cost_micros),
      costEur: Number(r.cost_micros) / 1_000_000,
    }));
  }

  monthlyCost(months: string[]): Record<string, number> {
    const out: Record<string, number> = {};
    for (const m of months) {
      const row = this.#sql("SELECT COALESCE(SUM(cost_micros), 0) AS micros FROM usage_monthly WHERE month = ?").get(m) as { micros: number };
      out[m] = row.micros / 1_000_000;
    }
    return out;
  }
}

/**
 * A call with no usage report (a stream that broke, or a call the app cancelled) was still
 * sent to the provider, which may bill it. Estimate it from what was sent and received.
 */
function estimateBrokenStream(r: RequestRecord): Usage | undefined {
  if (!r.route) return undefined;
  const input = estimateTokens((r.redactedMessages ?? []).map((m) => m.content).join("\n"));
  return { inputTokens: input, outputTokens: estimateTokens(r.redactedResponse ?? ""), estimated: true };
}

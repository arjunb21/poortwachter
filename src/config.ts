/**
 * The one YAML config file, validated and turned into camelCase objects.
 *
 * Validation is strict on purpose: a misspelled key is an error, not a silently
 * ignored setting, and secrets are only ever *names* of environment variables.
 */
import { readFileSync } from "node:fs";
import { parse as parseYaml } from "yaml";
import { z } from "zod";

export class ConfigError extends Error {
  override name = "ConfigError";
}

const httpUrl = z
  .string()
  .url()
  .refine((u) => /^https?:\/\//.test(u), "must be an http(s) URL")
  .transform((u) => u.replace(/\/+$/, ""));

const id = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/, "use lowercase letters, digits, - and _");
const envName = z.string().regex(/^[A-Z_][A-Z0-9_]*$/, "must be an environment variable name");

const budget = z
  .strictObject({
    monthly: z.number().positive(),
    warn_at_percent: z.number().min(1).max(100).default(80),
  })
  .transform((b) => ({ monthly: b.monthly, warnAtPercent: b.warn_at_percent }));

const provider = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("ollama"),
    base_url: httpUrl.default("http://127.0.0.1:11434"),
    timeout_ms: z.number().int().positive().default(120_000),
  }),
  z.strictObject({
    type: z.literal("openai"),
    base_url: httpUrl.default("https://api.openai.com/v1"),
    api_key_env: envName.default("OPENAI_API_KEY"),
    timeout_ms: z.number().int().positive().default(120_000),
  }),
  z.strictObject({
    type: z.literal("anthropic"),
    base_url: httpUrl.default("https://api.anthropic.com"),
    api_key_env: envName.default("ANTHROPIC_API_KEY"),
    timeout_ms: z.number().int().positive().default(120_000),
  }),
]);

const schema = z.strictObject({
  server: z
    .strictObject({
      host: z.string().default("127.0.0.1"),
      port: z.number().int().min(0).max(65535).default(8787),
      body_limit_kb: z.number().int().positive().max(10_240).default(512),
      // false: use the connection's address. A list: read the client address from X-Forwarded-For when the
      // connection comes from one of these proxy addresses or ranges. true trusts any sender: avoid it.
      trust_proxy: z.union([z.boolean(), z.array(z.string().min(1)).min(1)]).default(false),
    })
    .default({ host: "127.0.0.1", port: 8787, body_limit_kb: 512, trust_proxy: false }),
  rate_limit: z
    .strictObject({ requests_per_minute: z.number().int().positive().default(60) })
    .default({ requests_per_minute: 60 }),
  privacy: z
    .strictObject({
      placeholder_language: z.enum(["nl", "en"]).default("nl"),
      // Checking text for personal data gets slower with very many hits, so very long input is refused.
      max_input_chars: z.number().int().positive().max(1_000_000).default(100_000),
    })
    .default({ placeholder_language: "nl", max_input_chars: 100_000 }),
  storage: z
    .strictObject({
      path: z.string().default("./data/poortwachter.db"),
      retention_days: z.number().int().positive().default(30),
      store_redacted_content: z.boolean().default(true),
    })
    .default({ path: "./data/poortwachter.db", retention_days: 30, store_redacted_content: true }),
  providers: z.record(id, provider),
  models: z
    .array(
      z.strictObject({
        name: z.string().min(1).max(128),
        routes: z.array(z.strictObject({ provider: id, model: z.string().min(1) })).min(1),
      }),
    )
    .min(1),
  prices: z.strictObject({
    currency: z.string().regex(/^[A-Z]{3}$/).default("EUR"),
    models: z.array(
      z.strictObject({
        provider: id,
        model: z.string().min(1),
        input_per_million: z.number().min(0),
        output_per_million: z.number().min(0),
      }),
    ),
  }),
  clients: z
    .array(
      z.strictObject({
        id,
        name: z.string().min(1).max(200),
        budget,
        projects: z.array(z.strictObject({ id, name: z.string().min(1).max(200), budget: budget.optional() })).default([]),
      }),
    )
    .min(1),
  dashboard: z
    .strictObject({
      enabled: z.boolean().default(true),
      admin_token_env: envName.default("POORTWACHTER_ADMIN_TOKEN"),
    })
    .default({ enabled: true, admin_token_env: "POORTWACHTER_ADMIN_TOKEN" }),
});

type Raw = z.output<typeof schema>;

export type ProviderConfig =
  | { type: "ollama"; baseUrl: string; timeoutMs: number }
  | { type: "openai" | "anthropic"; baseUrl: string; apiKeyEnv: string; timeoutMs: number };

export interface Budget {
  monthly: number;
  warnAtPercent: number;
}

export interface Config {
  server: { host: string; port: number; bodyLimitBytes: number; trustProxy: boolean | string[] };
  rateLimit: { requestsPerMinute: number };
  privacy: { placeholderLanguage: "nl" | "en"; maxInputChars: number };
  storage: { path: string; retentionDays: number; storeRedactedContent: boolean };
  providers: Record<string, ProviderConfig>;
  models: { name: string; routes: { provider: string; model: string }[] }[];
  prices: { currency: string; models: { provider: string; model: string; inputPerMillion: number; outputPerMillion: number }[] };
  clients: { id: string; name: string; budget: Budget; projects: { id: string; name: string; budget?: Budget }[] }[];
  dashboard: { enabled: boolean; adminTokenEnv: string };
}

export function parseConfig(input: unknown): Config {
  const result = schema.safeParse(input);
  if (!result.success) {
    const lines = result.error.issues.map((i) => {
      const where = i.path.join(".") || "(root)";
      const keys = "keys" in i && Array.isArray(i.keys) ? ` (${i.keys.join(", ")})` : "";
      return `  ${where}: ${i.message}${keys}`;
    });
    throw new ConfigError(`Invalid config:\n${lines.join("\n")}`);
  }
  const config = toConfig(result.data);
  crossCheck(config);
  return config;
}

export function loadConfig(path: string): Config {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    throw new ConfigError(`Cannot read config file ${path}`);
  }
  return parseConfig(parseYaml(text));
}

function toConfig(r: Raw): Config {
  const providers: Record<string, ProviderConfig> = {};
  for (const [name, p] of Object.entries(r.providers)) {
    providers[name] =
      p.type === "ollama"
        ? { type: "ollama", baseUrl: p.base_url, timeoutMs: p.timeout_ms }
        : { type: p.type, baseUrl: p.base_url, apiKeyEnv: p.api_key_env, timeoutMs: p.timeout_ms };
  }
  return {
    server: { host: r.server.host, port: r.server.port, bodyLimitBytes: r.server.body_limit_kb * 1024, trustProxy: r.server.trust_proxy },
    rateLimit: { requestsPerMinute: r.rate_limit.requests_per_minute },
    privacy: { placeholderLanguage: r.privacy.placeholder_language, maxInputChars: r.privacy.max_input_chars },
    storage: { path: r.storage.path, retentionDays: r.storage.retention_days, storeRedactedContent: r.storage.store_redacted_content },
    providers,
    models: r.models,
    prices: {
      currency: r.prices.currency,
      models: r.prices.models.map((m) => ({
        provider: m.provider,
        model: m.model,
        inputPerMillion: m.input_per_million,
        outputPerMillion: m.output_per_million,
      })),
    },
    clients: r.clients.map((c) => ({
      id: c.id,
      name: c.name,
      budget: c.budget,
      projects: c.projects.map((p) => (p.budget ? { id: p.id, name: p.name, budget: p.budget } : { id: p.id, name: p.name })),
    })),
    dashboard: { enabled: r.dashboard.enabled, adminTokenEnv: r.dashboard.admin_token_env },
  };
}

/** Rules that span several sections of the file. */
function crossCheck(c: Config): void {
  const problems: string[] = [];
  const priced = new Set(c.prices.models.map((p) => `${p.provider}\u0000${p.model}`));
  const modelNames = new Set<string>();
  for (const m of c.models) {
    if (modelNames.has(m.name)) problems.push(`models: "${m.name}" is defined twice`);
    modelNames.add(m.name);
    for (const r of m.routes) {
      if (!c.providers[r.provider]) problems.push(`models.${m.name}: provider "${r.provider}" is not defined under providers`);
      if (!priced.has(`${r.provider}\u0000${r.model}`)) {
        problems.push(`models.${m.name}: no price for ${r.provider}/${r.model}; add it under prices.models (0 is allowed)`);
      }
    }
  }
  const clientIds = new Set<string>();
  for (const client of c.clients) {
    if (clientIds.has(client.id)) problems.push(`clients: id "${client.id}" is used twice`);
    clientIds.add(client.id);
    const projectIds = new Set<string>();
    for (const p of client.projects) {
      if (projectIds.has(p.id)) problems.push(`clients.${client.id}: project id "${p.id}" is used twice`);
      projectIds.add(p.id);
      if (p.budget && p.budget.monthly > client.budget.monthly) {
        problems.push(`clients.${client.id}.projects.${p.id}: budget is larger than the client's budget`);
      }
    }
  }
  if (problems.length > 0) throw new ConfigError(`Invalid config:\n${problems.map((p) => `  ${p}`).join("\n")}`);
}

/** Start a real gateway on a random port, wired to fake upstreams and in-memory hooks. */
import { Writable } from "node:stream";
import { parseConfig, type Config } from "../../src/config.ts";
import { GatewayError } from "../../src/errors.ts";
import type { Caller, GatewayHooks, RequestRecord } from "../../src/hooks.ts";
import { buildServer } from "../../src/server.ts";
import type { WireType } from "./echo-upstream.ts";

export const TEST_KEY = "pwk_test_key_for_unit_tests_only_0000000000";

export function configFor(routes: { type: WireType; url: string }[], overrides: Record<string, unknown> = {}): Config {
  const providers: Record<string, unknown> = {};
  routes.forEach((r, i) => {
    const name = `up${i + 1}`;
    providers[name] =
      r.type === "ollama"
        ? { type: "ollama", base_url: r.url, timeout_ms: 5000 }
        : r.type === "openai"
          ? { type: "openai", base_url: `${r.url}/v1`, api_key_env: "TEST_UPSTREAM_KEY", timeout_ms: 5000 }
          : { type: "anthropic", base_url: r.url, api_key_env: "TEST_UPSTREAM_KEY", timeout_ms: 5000 };
  });
  return parseConfig({
    providers,
    models: [{ name: "assistant", routes: routes.map((_r, i) => ({ provider: `up${i + 1}`, model: "upstream-model" })) }],
    prices: { models: routes.map((_r, i) => ({ provider: `up${i + 1}`, model: "upstream-model", input_per_million: 1, output_per_million: 2 })) },
    clients: [{ id: "acme", name: "Acme BV", budget: { monthly: 200 }, projects: [{ id: "bot", name: "Bot" }] }],
    ...overrides,
  });
}

export class MemoryHooks implements GatewayHooks {
  records: RequestRecord[] = [];
  budgetError: GatewayError | undefined;
  warning: string | undefined;
  authenticate(key: string | undefined): Caller {
    if (key !== TEST_KEY) throw new GatewayError(401, "invalid_api_key", "Invalid or missing API key.");
    return { keyId: "key_1", clientId: "acme", projectId: "bot" };
  }
  checkBudget() {
    if (this.budgetError) throw this.budgetError;
    return this.warning ? { warning: this.warning } : {};
  }
  record(r: RequestRecord) {
    this.records.push(r);
  }
}

export async function startGateway(config: Config, hooks: GatewayHooks = new MemoryHooks()) {
  process.env.TEST_UPSTREAM_KEY = "upstream-secret-key";
  let logs = "";
  const logStream = new Writable({
    write(chunk: Buffer, _enc, cb) {
      logs += chunk.toString("utf8");
      cb();
    },
  });
  const app = await buildServer({ config, hooks, logStream });
  await app.listen({ port: 0, host: "127.0.0.1" });
  const address = app.server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return {
    app,
    hooks,
    url: `http://127.0.0.1:${port}`,
    logs: () => logs,
    close: () => app.close(),
  };
}

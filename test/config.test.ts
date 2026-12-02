import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { ConfigError, parseConfig } from "../src/config.ts";

const example = () => parse(readFileSync(new URL("../poortwachter.example.yaml", import.meta.url), "utf8")) as Record<string, unknown>;

describe("config", () => {
  it("accepts the example config and applies defaults", () => {
    const c = parseConfig(example());
    expect(c.server.port).toBe(8787);
    expect(c.models[0]!.routes[0]).toEqual({ provider: "local", model: "gemma4:e2b" });
    expect(c.clients[0]!.budget.monthly).toBe(200);
    expect(c.privacy.placeholderLanguage).toBe("nl");
    expect(c.storage.retentionDays).toBe(30);
  });

  it("accepts the docker-compose config, which stores its database in the /data volume", () => {
    const c = parseConfig(parse(readFileSync(new URL("../docker/poortwachter.yaml", import.meta.url), "utf8")));
    expect(c.server.host).toBe("0.0.0.0");
    expect(c.storage.path).toBe("/data/poortwachter.db");
    expect(c.providers.local).toMatchObject({ type: "ollama", baseUrl: "http://host.docker.internal:11434" });
  });

  it("accepts trust_proxy as false or a list of proxy addresses, and checks every address", () => {
    const withTrust = (v: unknown) => {
      const raw = example();
      (raw.server as Record<string, unknown>).trust_proxy = v;
      return parseConfig(raw).server.trustProxy;
    };
    expect(withTrust(false)).toBe(false);
    expect(withTrust(["127.0.0.1", "10.0.0.0/8", "::1", "fd00::/8", "loopback"])).toEqual(["127.0.0.1", "10.0.0.0/8", "::1", "fd00::/8", "loopback"]);
    expect(() => withTrust(1)).toThrow(ConfigError);
    expect(() => withTrust([])).toThrow(ConfigError);
    expect(() => withTrust(["not-an-ip"])).toThrow(/not-an-ip/);
    expect(() => withTrust(["10.0.0.0/33"])).toThrow(ConfigError);
    // true would believe any sender's X-Forwarded-For.
    expect(() => withTrust(true)).toThrow(/trust_proxy/);
  });

  it("refuses to send the default OpenAI or Anthropic key to a custom base_url unless api_key_env is set", () => {
    const withProvider = (p: Record<string, unknown>) => {
      const raw = example();
      (raw.providers as Record<string, unknown>).gpu = p;
      return parseConfig(raw);
    };
    expect(() => withProvider({ type: "openai", base_url: "https://gpu-box.internal/v1" })).toThrow(/api_key_env/);
    expect(() => withProvider({ type: "anthropic", base_url: "https://proxy.internal" })).toThrow(/api_key_env/);
    expect(withProvider({ type: "openai", base_url: "https://gpu-box.internal/v1", api_key_env: "GPU_KEY" }).providers.gpu).toMatchObject({ apiKeyEnv: "GPU_KEY" });
    expect(withProvider({ type: "openai" }).providers.gpu).toMatchObject({ apiKeyEnv: "OPENAI_API_KEY", baseUrl: "https://api.openai.com/v1" });
  });

  it("refuses plain http for a provider that gets a key, except on this machine", () => {
    const withProvider = (p: Record<string, unknown>) => {
      const raw = example();
      (raw.providers as Record<string, unknown>).gpu = p;
      return parseConfig(raw);
    };
    expect(() => withProvider({ type: "openai", base_url: "http://gpu-box:8000/v1", api_key_env: "GPU_KEY" })).toThrow(/https/);
    expect(withProvider({ type: "openai", base_url: "http://127.0.0.1:8000/v1", api_key_env: "GPU_KEY" }).providers.gpu).toBeDefined();
    expect(withProvider({ type: "openai", base_url: "http://localhost:8000/v1", api_key_env: "GPU_KEY" }).providers.gpu).toBeDefined();
  });

  it("fills in defaults for a minimal config", () => {
    const c = parseConfig({
      providers: { local: { type: "ollama" } },
      models: [{ name: "m", routes: [{ provider: "local", model: "x" }] }],
      prices: { models: [{ provider: "local", model: "x", input_per_million: 0, output_per_million: 0 }] },
      clients: [{ id: "c", name: "C", budget: { monthly: 10 } }],
    });
    expect(c.server).toMatchObject({ host: "127.0.0.1", port: 8787, bodyLimitBytes: 512 * 1024 });
    expect(c.rateLimit.requestsPerMinute).toBe(60);
    expect(c.clients[0]!.budget.warnAtPercent).toBe(80);
    expect(c.providers.local).toMatchObject({ type: "ollama", baseUrl: "http://127.0.0.1:11434" });
  });

  it("refuses an API key written in the file: keys come from environment variables only", () => {
    const raw = example();
    (raw.providers as Record<string, Record<string, unknown>>).openai!.api_key = "sk-test-123";
    expect(() => parseConfig(raw)).toThrow(ConfigError);
  });

  it("refuses misspelled keys instead of ignoring them", () => {
    const raw = example();
    (raw.server as Record<string, unknown>).prot = 9000;
    expect(() => parseConfig(raw)).toThrow(/prot/);
  });

  it("refuses a route to a provider that is not defined", () => {
    const raw = example();
    (raw.models as { routes: unknown[] }[])[0]!.routes.push({ provider: "nope", model: "x" });
    expect(() => parseConfig(raw)).toThrow(/nope/);
  });

  it("refuses a route without a price, so costs are never silently zero", () => {
    const raw = example();
    (raw.models as { routes: unknown[] }[])[0]!.routes.push({ provider: "openai", model: "unpriced-model" });
    expect(() => parseConfig(raw)).toThrow(/unpriced-model/);
  });

  it("refuses a project budget larger than its client's budget", () => {
    const raw = example();
    const projects = (raw.clients as { projects: { budget?: unknown }[] }[])[0]!.projects;
    projects[1]!.budget = { monthly: 500 };
    expect(() => parseConfig(raw)).toThrow(/hr-assistant/);
  });

  it("refuses duplicate client ids", () => {
    const raw = example();
    (raw.clients as unknown[]).push({ id: "acme", name: "Again", budget: { monthly: 1 } });
    expect(() => parseConfig(raw)).toThrow(/acme/);
  });

  it("refuses a non-http base URL", () => {
    const raw = example();
    (raw.providers as Record<string, Record<string, unknown>>).local!.base_url = "file:///etc/passwd";
    expect(() => parseConfig(raw)).toThrow(ConfigError);
  });
});

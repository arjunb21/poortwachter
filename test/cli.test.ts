import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const dir = mkdtempSync(join(tmpdir(), "pw-cli-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const cli = join(import.meta.dirname, "..", "bin", "poortwachter.mjs");
const configPath = join(dir, "poortwachter.yaml");
writeFileSync(
  configPath,
  readFileSync(join(import.meta.dirname, "..", "poortwachter.example.yaml"), "utf8")
    .replace("./data/poortwachter.db", join(dir, "pw.db"))
    .replace("port: 8787", "port: 0"),
);
const run = (...args: string[]) => execFileSync(cli, [...args, "--config", configPath], { encoding: "utf8" });

describe("cli", () => {
  it("creates a key, prints it once, lists it without the secret and revokes it", () => {
    const out = run("keys", "create", "--client", "acme", "--project", "support-bot", "--name", "website");
    const key = /pwk_[A-Za-z0-9_-]{43}/.exec(out)?.[0];
    expect(key).toBeDefined();
    const id = /key_[0-9a-f]{12}/.exec(out)?.[0];
    const list = run("keys", "list");
    expect(list).toContain(id);
    expect(list).toContain("acme");
    expect(list).not.toContain(key!);
    expect(run("keys", "revoke", id!)).toContain("Revoked");
    expect(run("keys", "list")).toContain("revoked");
  });

  it("explains a bad config instead of crashing", () => {
    const bad = join(dir, "bad.yaml");
    writeFileSync(bad, "providers: {}\nmodels: []\n");
    let message = "";
    try {
      execFileSync(cli, ["keys", "list", "--config", bad], { encoding: "utf8", stdio: "pipe" });
    } catch (e) {
      message = String((e as { stderr: string }).stderr);
    }
    expect(message).toContain("Invalid config");
  });

  it("serves: starts, answers /healthz, and stops cleanly on SIGTERM", async () => {
    const child = spawn(cli, ["serve", "--config", configPath], { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, POORTWACHTER_ADMIN_TOKEN: "admin-token-for-tests-0123456789" } });
    let out = "";
    const url = await new Promise<string>((resolve, reject) => {
      child.stdout.on("data", (d: Buffer) => {
        out += d.toString();
        const m = /listening on (http:\/\/\S+)/.exec(out);
        if (m) resolve(m[1]!);
      });
      child.on("exit", () => reject(new Error(out)));
    });
    expect(await (await fetch(`${url}/healthz`)).json()).toEqual({ status: "ok" });
    const code = await new Promise<number | null>((resolve) => {
      child.on("exit", resolve);
      child.kill("SIGTERM");
    });
    expect(code).toBe(0);
  });
});

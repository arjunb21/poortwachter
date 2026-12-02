/**
 * Command line:
 *   poortwachter serve                     start the gateway
 *   poortwachter keys create --client acme --project support-bot [--name website]
 *   poortwachter keys list
 *   poortwachter keys revoke <key-id>
 *   poortwachter purge                     delete audit rows past the retention period
 * Every command takes --config <file> (default: ./poortwachter.yaml).
 */
import { parseArgs } from "node:util";
import { ConfigError, loadConfig } from "./config.ts";
import { registerDashboard } from "./dashboard/routes.ts";
import { buildServer } from "./server.ts";
import { Store } from "./storage/store.ts";

const HOUR = 3_600_000;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    config: { type: "string", default: "poortwachter.yaml" },
    client: { type: "string" },
    project: { type: "string" },
    name: { type: "string", default: "" },
    help: { type: "boolean", short: "h", default: false },
  },
});

const usage = `Usage:
  poortwachter serve [--config poortwachter.yaml]
  poortwachter keys create --client <id> --project <id> [--name <label>]
  poortwachter keys list
  poortwachter keys revoke <key-id>
  poortwachter purge`;

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

async function main(): Promise<void> {
  const [command, sub, arg] = positionals;
  if (values.help || !command) {
    console.log(usage);
    return;
  }
  let config;
  try {
    config = loadConfig(values.config);
  } catch (err) {
    if (err instanceof ConfigError) fail(err.message);
    throw err;
  }
  const store = new Store({ path: config.storage.path, config });

  if (command === "keys" && sub === "create") {
    if (!values.client || !values.project) fail("keys create needs --client and --project.");
    try {
      const { id, key } = store.createKey({ clientId: values.client, projectId: values.project, name: values.name ?? "" });
      console.log(`Created ${id} for ${values.client}/${values.project}.\n\n  ${key}\n\nThis key is shown once and stored only as a hash. Give it to the app; it cannot be recovered.`);
    } catch (err) {
      fail((err as Error).message);
    }
  } else if (command === "keys" && sub === "list") {
    const keys = store.listKeys();
    if (keys.length === 0) console.log("No keys yet. Create one with: poortwachter keys create --client <id> --project <id>");
    for (const k of keys) {
      const state = k.revokedAt ? `revoked ${new Date(k.revokedAt).toISOString().slice(0, 10)}` : "active";
      const used = k.lastUsedAt ? new Date(k.lastUsedAt).toISOString().slice(0, 16).replace("T", " ") : "never";
      console.log(`${k.id}  ${k.prefix}…  ${k.clientId}/${k.projectId}  ${k.name || "-"}  ${state}  last used: ${used}`);
    }
  } else if (command === "keys" && sub === "revoke") {
    if (!arg) fail("keys revoke needs a key id (see: poortwachter keys list).");
    console.log(store.revokeKey(arg) ? `Revoked ${arg}.` : `No active key with id ${arg}.`);
  } else if (command === "purge") {
    console.log(`Deleted ${store.purgeExpired()} audit rows older than ${config.storage.retentionDays} days.`);
  } else if (command === "serve") {
    await serve(config, store);
    return;
  } else {
    fail(usage);
  }
  store.close();
}

async function serve(config: ReturnType<typeof loadConfig>, store: Store): Promise<void> {
  store.purgeExpired();
  const purgeTimer = setInterval(() => store.purgeExpired(), HOUR);
  purgeTimer.unref();

  const adminToken = process.env[config.dashboard.adminTokenEnv] ?? "";
  // A short token could be guessed; better no dashboard than a weak one.
  const dashboardOn = config.dashboard.enabled && adminToken.length >= 16;
  const app = await buildServer({
    config,
    hooks: store,
    register: (a) => {
      if (dashboardOn) registerDashboard(a, { store, config, adminToken });
    },
  });
  await app.listen({ host: config.server.host, port: config.server.port });
  const address = app.server.address();
  const port = typeof address === "object" && address ? address.port : config.server.port;
  const url = `http://${config.server.host.includes(":") ? `[${config.server.host}]` : config.server.host}:${port}`;
  console.log(`Poortwachter listening on ${url}`);
  if (config.dashboard.enabled) {
    if (dashboardOn) console.log(`Dashboard: ${url}/dashboard/`);
    else if (adminToken) console.log(`Dashboard off: ${config.dashboard.adminTokenEnv} must be at least 16 characters (try: openssl rand -hex 24).`);
    else console.log(`Dashboard off: set ${config.dashboard.adminTokenEnv} to turn it on.`);
  }
  if (!["127.0.0.1", "localhost", "::1"].includes(config.server.host)) {
    console.log("Note: listening beyond localhost. Put a TLS-terminating reverse proxy in front (see README, Running behind HTTPS).");
  }

  const stop = async () => {
    clearInterval(purgeTimer);
    await app.close();
    store.close();
    process.exit(0);
  };
  process.once("SIGINT", () => void stop());
  process.once("SIGTERM", () => void stop());
}

await main();

/**
 * `npm run demo`: a gateway with fictional clients, six months of synthetic
 * history and a handful of live requests through the local Ollama model, so
 * every part of the dashboard has something to show.
 *
 * Everything is synthetic: the "Voorbeeld" clients, the prices, and the personal
 * data in the prompts (checksum-valid but invented BSNs and IBANs, example.*
 * e-mail domains). The seeded history is redacted by the same RequestRedactor the
 * gateway uses, so the database holds placeholders only. No cloud provider is
 * ever called: the "cloud" route points at a closed local port.
 *
 * Options: --no-live (skip the live requests), --port <n>.
 */
import { randomBytes } from "node:crypto";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { loadConfig, type Config } from "../src/config.ts";
import { registerDashboard } from "../src/dashboard/routes.ts";
import type { RequestRecord } from "../src/hooks.ts";
import type { ChatRequest } from "../src/types.ts";
import { RequestRedactor, type PiiCounts } from "../src/privacy/redactor.ts";
import { buildServer } from "../src/server.ts";
import { Store } from "../src/storage/store.ts";

export interface DemoPrompt {
  client: string;
  project: string;
  model: "assistant" | "assistant-cloud";
  format: "openai" | "anthropic";
  stream: boolean;
  text: string;
  /** The synthetic personal data in `text`, to check it never gets stored. */
  personalData: string[];
  /** A short reply for the seeded history. Placeholders only. */
  reply: string;
}

export const DEMO_PROMPTS: DemoPrompt[] = [
  {
    client: "verzekeringen",
    project: "claims-assistant",
    model: "assistant",
    format: "openai",
    stream: false,
    text: "Vat deze schadeclaim samen in twee zinnen. Klant: Sanne de Vries, geboren 12-03-1987, BSN 111222333, e-mail sanne.devries@example.nl. Uitkering naar NL91 ABNA 0417 1643 00. Waterschade in de keuken, Kerkstraat 12, 1234 AB Utrecht.",
    personalData: ["Sanne de Vries", "12-03-1987", "111222333", "sanne.devries@example.nl", "NL91 ABNA 0417 1643 00", "Kerkstraat 12", "1234 AB"],
    reply: "[PERSOON_1] meldt waterschade in de keuken op [ADRES_1]. Na beoordeling volgt uitkering naar [IBAN_1].",
  },
  {
    client: "verzekeringen",
    project: "customer-mail",
    model: "assistant",
    format: "openai",
    stream: true,
    text: "Schrijf een korte, vriendelijke e-mail aan Pieter Jansen (pieter.jansen@example.com, 06-12345678): zijn claim is goedgekeurd en het bedrag staat binnen vijf werkdagen op NL76RABO3531517942.",
    personalData: ["Pieter Jansen", "pieter.jansen@example.com", "06-12345678", "NL76RABO3531517942"],
    reply: "Beste [PERSOON_1], goed nieuws: uw claim is goedgekeurd. Het bedrag staat binnen vijf werkdagen op [IBAN_1].",
  },
  {
    client: "logistiek",
    project: "planning-bot",
    model: "assistant-cloud",
    format: "openai",
    stream: false,
    text: "Chauffeur Daan Bakker (06-23456789) levert morgen op Stationsweg 45, 3511 AB Utrecht. Maak een korte planning voor de ochtend.",
    personalData: ["Daan Bakker", "06-23456789", "Stationsweg 45", "3511 AB"],
    reply: "07:30 vertrek depot. 08:15 levering [ADRES_1], [POSTCODE_1]. Bel [PERSOON_1] op [TELEFOON_1] bij vertraging.",
  },
  {
    client: "logistiek",
    project: "hr-assistant",
    model: "assistant",
    format: "anthropic",
    stream: false,
    text: "Stel een korte bevestiging op voor de nieuwe medewerker Lotte van den Berg, BSN 234567892. Haar salaris gaat naar NL20INGB0001234567. Zij begint op 1 februari.",
    personalData: ["Lotte van den Berg", "234567892", "NL20INGB0001234567"],
    reply: "Welkom [PERSOON_1]. We hebben je BSN [BSN_1] en rekeningnummer [IBAN_1] ontvangen. Je begint op 1 februari.",
  },
  {
    client: "logistiek",
    project: "hr-assistant",
    model: "assistant",
    format: "anthropic",
    stream: true,
    text: "Eva Visser (geboren 03-07-1992) vraagt hoeveel verlofdagen ze nog heeft. Schrijf een kort antwoord dat we haar mailen op eva.visser@example.org.",
    personalData: ["Eva Visser", "03-07-1992", "eva.visser@example.org"],
    reply: "Beste [PERSOON_1], we sturen je overzicht van de verlofdagen naar [EMAIL_1].",
  },
  {
    client: "verzekeringen",
    project: "claims-assistant",
    model: "assistant",
    format: "openai",
    stream: true,
    text: "Controleer of deze gegevens compleet zijn: naam Bram Smit, BSN 314159265, IBAN NL44 RABO 0123 4567 89, adres Dorpsstraat 3, 9711 LC Groningen.",
    personalData: ["Bram Smit", "314159265", "NL44 RABO 0123 4567 89", "Dorpsstraat 3", "9711 LC"],
    reply: "Compleet: naam [PERSOON_1], [BSN_1], [IBAN_1] en adres [ADRES_1], [POSTCODE_1].",
  },
  {
    client: "logistiek",
    project: "planning-bot",
    model: "assistant-cloud",
    format: "openai",
    stream: true,
    text: "Bel klant Mohammed Yilmaz op +31 20 765 4321 over de levering op Lindenlaan 8, 2011 AB Haarlem. Schrijf wat ik moet zeggen in drie zinnen.",
    personalData: ["Mohammed Yilmaz", "+31 20 765 4321", "Lindenlaan 8", "2011 AB"],
    reply: "Goedemiddag [PERSOON_1], ik bel over de levering op [ADRES_1]. Schikt morgenochtend?",
  },
  {
    client: "studio",
    project: "website-chat",
    model: "assistant",
    format: "openai",
    stream: false,
    text: "Een bezoeker, Noor de Jong (noor.dejong@example.nl), vraagt om een offerte voor een nieuwe website. Schrijf een kort antwoord.",
    personalData: ["Noor de Jong", "noor.dejong@example.nl"],
    reply: "Beste [PERSOON_1], dank voor je aanvraag. We sturen de offerte naar [EMAIL_1].",
  },
];

/** Spend per client and project, in EUR, for the current month so far (to the 20th or so). */
const CURRENT_TARGETS: Record<string, number> = {
  "verzekeringen/claims-assistant": 26.4,
  "verzekeringen/customer-mail": 7.6,
  "logistiek/planning-bot": 14.2,
  "logistiek/hr-assistant": 8.1,
  "studio/website-chat": 26.9,
};

/**
 * Earlier months as a share of this month's spend (oldest first): steady growth that stays
 * within every hard limit, as it would have to, since the gateway refuses requests past it.
 */
const PAST_SHARES = [0.45, 0.55, 0.62, 0.7, 0.8];

/** A small deterministic random generator, so the demo looks the same every run. */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Fill the store with six months of synthetic, already-redacted requests. The current
 * month ends at `now`; earlier months span the whole month.
 */
export function seedHistory(store: Store, config: Config, now: number): void {
  const rnd = random(20261202);
  const price = (provider: string, model: string) => config.prices.models.find((p) => p.provider === provider && p.model === model);
  const cloud = price("cloud", "example-cloud-model");
  const local = price("local", "gemma4:e2b");
  if (!cloud || !local) throw new Error("demo.yaml needs prices for cloud/example-cloud-model and local/gemma4:e2b");
  // The prompts never change, so each is redacted once (by the real redactor) and reused.
  const cache = new Map<DemoPrompt, { request: ChatRequest; counts: PiiCounts; reply: string }>();
  const redacted = (prompt: DemoPrompt) => {
    let hit = cache.get(prompt);
    if (!hit) {
      const redactor = new RequestRedactor({ language: config.privacy.placeholderLanguage });
      const { request, counts } = redactor.redact({ model: prompt.model, stream: prompt.stream, messages: [{ role: "user", content: prompt.text }] });
      hit = { request, counts, reply: redactor.maskForLog(prompt.reply) };
      cache.set(prompt, hit);
    }
    return hit;
  };
  const current = new Date(now);
  const monthStart = (offset: number) => Date.UTC(current.getUTCFullYear(), current.getUTCMonth() - offset, 1);

  for (let offset = 5; offset >= 0; offset--) {
    const start = monthStart(offset);
    // This month's history ends an hour ago, but never before the month began (the first hour of the 1st).
    const end = offset === 0 ? Math.max(start, now - 3_600_000) : monthStart(offset - 1) - 1;
    const share = offset === 0 ? 1 : (PAST_SHARES[5 - offset] ?? 1);

    for (const [key, target] of Object.entries(CURRENT_TARGETS)) {
      const [clientId, projectId] = key.split("/") as [string, string];
      const prompts = DEMO_PROMPTS.filter((p) => p.client === clientId && p.project === projectId);
      if (prompts.length === 0) throw new Error(`No demo prompt for ${key}`);
      const goal = target * share;
      let spent = 0;
      const records: RequestRecord[] = [];
      while (spent < goal) {
        const prompt = prompts[records.length % prompts.length] as DemoPrompt;
        const { request, counts, reply } = redacted(prompt);
        // Pretend each request carried a longer document: claims files, e-mail threads, rosters.
        const inputTokens = Math.round(9_000 + rnd() * 14_000);
        const outputTokens = Math.round(250 + rnd() * 900);
        const failed = rnd() < 0.03;
        const failover = !failed && rnd() < 0.06;
        const rate = failover ? local : cloud;
        spent += failed ? 0 : (inputTokens * rate.inputPerMillion + outputTokens * rate.outputPerMillion) / 1_000_000;
        records.push({
          id: randomBytes(12).toString("hex"),
          startedAt: 0,
          caller: { keyId: "demo", clientId, projectId },
          endpoint: prompt.format,
          modelRequested: "assistant-cloud",
          stream: prompt.stream,
          route: failed ? undefined : failover ? { provider: "local", model: "gemma4:e2b" } : { provider: "cloud", model: "example-cloud-model" },
          attempts: failed
            ? [{ provider: "cloud", model: "example-cloud-model", error: "cloud answered with HTTP 503" }, { provider: "local", model: "gemma4:e2b", error: "local answered with HTTP 503" }]
            : failover
              ? [{ provider: "cloud", model: "example-cloud-model", error: "cloud answered with HTTP 503" }, { provider: "local", model: "gemma4:e2b" }]
              : [{ provider: "cloud", model: "example-cloud-model" }],
          httpStatus: failed ? 502 : 200,
          errorCode: failed ? "providers_unavailable" : undefined,
          latencyMs: Math.round(600 + rnd() * 2400),
          usage: failed ? undefined : { inputTokens, outputTokens, estimated: false },
          piiCounts: counts,
          redactedMessages: request.messages,
          redactedResponse: failed ? undefined : reply,
        });
      }
      // Spread the requests evenly over the period, oldest first.
      records.forEach((r, i) => {
        r.startedAt = Math.round(start + ((end - start) * (i + 0.5)) / records.length);
        store.record(r);
      });
    }
  }
}

// ---------- running the demo ----------

async function sendLive(url: string, keys: Map<string, string>): Promise<void> {
  for (const p of DEMO_PROMPTS) {
    const key = keys.get(`${p.client}/${p.project}`) ?? "";
    const openai = p.format === "openai";
    const res = await fetch(`${url}${openai ? "/v1/chat/completions" : "/v1/messages"}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(openai ? { authorization: `Bearer ${key}` } : { "x-api-key": key }) },
      body: JSON.stringify({ model: p.model, stream: p.stream, max_tokens: 160, messages: [{ role: "user", content: p.text }] }),
    });
    await res.text();
    console.log(`  ${res.status}  ${p.client}/${p.project}  ${p.model}${p.stream ? " (stream)" : ""}  removed: ${res.headers.get("x-poortwachter-redactions") ?? "-"}`);
  }
}

/**
 * The demo's admin token. A token from the environment may be a real one, so it is used but never
 * printed; only a token the demo generated itself is shown.
 */
export function demoAdminToken(fromEnv: string | undefined, envName = "POORTWACHTER_ADMIN_TOKEN"): { token: string; notice: string } {
  if (fromEnv && fromEnv.length >= 16) return { token: fromEnv, notice: `Admin token: the one in $${envName}.` };
  const token = randomBytes(18).toString("base64url");
  return { token, notice: `Admin token for this demo: ${token}` };
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { "no-live": { type: "boolean" }, port: { type: "string" } } });
  const config = loadConfig(join(import.meta.dirname, "..", "demo", "demo.yaml"));
  if (values.port) config.server.port = Number(values.port);
  // The demo database is rebuilt on every run.
  for (const suffix of ["", "-wal", "-shm"]) rmSync(`${config.storage.path}${suffix}`, { force: true });
  const store = new Store({ path: config.storage.path, config });
  seedHistory(store, config, Date.now());

  const { token: adminToken, notice: tokenNotice } = demoAdminToken(process.env[config.dashboard.adminTokenEnv], config.dashboard.adminTokenEnv);
  const keys = new Map<string, string>();
  for (const c of config.clients) for (const p of c.projects) keys.set(`${c.id}/${p.id}`, store.createKey({ clientId: c.id, projectId: p.id, name: "demo" }).key);

  const app = await buildServer({ config, hooks: store, register: (a) => registerDashboard(a, { store, config, adminToken, demo: true }) });
  await app.listen({ host: config.server.host, port: config.server.port });
  const url = `http://${config.server.host}:${config.server.port}`;
  console.log(`Demo gateway on ${url} with six months of synthetic history.`);

  if (!values["no-live"]) {
    const ollama = await fetch("http://127.0.0.1:11434/api/tags").catch(() => undefined);
    if (ollama?.ok) {
      console.log("Sending the demo prompts through the gateway to the local model:");
      await sendLive(url, keys);
    } else {
      console.log("Ollama is not running on 127.0.0.1:11434, so no live requests were sent (history only).");
    }
  }

  console.log(`\nDashboard: ${url}/dashboard/`);
  console.log(tokenNotice);
  console.log("Press Ctrl+C to stop.");
  const stop = async () => {
    await app.close();
    store.close();
    process.exit(0);
  };
  process.on("SIGINT", () => void stop());
  process.on("SIGTERM", () => void stop());
}

if (import.meta.main) await main();

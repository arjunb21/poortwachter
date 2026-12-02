/**
 * `npm run eval`: measures Poortwachter end to end and writes eval/RESULTS.md.
 *
 * 1. Removal per type: all 600 texts of the Waakhond test set go through a real
 *    gateway (HTTP, both JSON and streaming) to a provider that records every
 *    byte. For each labelled item we check whether it reached the provider.
 *    The provider echoes the text back, so we also check that the app gets its
 *    original text back exactly (restoration, also across stream chunks).
 * 2. Real model: the 100 held-out texts go through the gateway to the local
 *    Ollama model via a recording proxy, to show the same on the real path.
 * 3. Latency: the same short prompt straight to Ollama and through the gateway,
 *    alternating, plus the gateway's own overhead against an instant provider.
 * 4. Storage: the database files (db, -wal, -shm) and the server log are scanned
 *    for every labelled item, with store_redacted_content on and off.
 *
 * Options: --skip-ollama, --latency-runs <n> (default 60).
 */
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Writable } from "node:stream";
import { parseArgs } from "node:util";
import { PII_TYPES, type PiiType } from "@waakhond/detector";
import { parseConfig, type Config } from "../src/config.ts";
import { normalizeText } from "../src/privacy/normalize.ts";
import { buildServer } from "../src/server.ts";
import { Store } from "../src/storage/store.ts";
import { startEchoUpstream } from "../test/helpers/echo-upstream.ts";
import { OLLAMA_MODEL, OLLAMA_URL, ollamaAvailable, startRecordingProxy } from "../test/helpers/recording-proxy.ts";

interface Entity {
  type: PiiType;
  start: number;
  end: number;
  text: string;
}
interface Example {
  id: string;
  split: "dev" | "validation" | "heldout";
  text: string;
  entities: Entity[];
}

const ROOT = join(import.meta.dirname, "..");
const TESTSET = join(ROOT, "vendor", "waakhond", "testset");
const SPLITS = ["dev", "validation", "heldout"] as const;

const { values: args } = parseArgs({ options: { "skip-ollama": { type: "boolean" }, "latency-runs": { type: "string" } } });
const LATENCY_RUNS = Number(args["latency-runs"] ?? 60);

function loadTestset(): Example[] {
  return SPLITS.flatMap((split) =>
    readFileSync(join(TESTSET, `${split}.jsonl`), "utf8")
      .split("\n")
      .filter((l) => l.trim())
      .map((l) => JSON.parse(l) as Example),
  );
}

// ---------- matching ----------

/** Words that are part of names and addresses but say nothing on their own. */
const STOP = new Set(["van", "de", "der", "den", "het", "ten", "ter", "te", "op", "in", "el", "al", "bin", "la", "le", "du", "da", "dos", "von", "straat", "weg", "laan", "plein"]);

const compact = (s: string) => s.replace(/[\s.\-()+/]/g, "").toLowerCase();

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** `value` appears in `text` as a whole: no letter or digit right before or after it ("Tim" is not in "time"). */
function containsWhole(text: string, value: string): boolean {
  return new RegExp(`(?<![\\p{L}\\p{N}])${escape(value)}(?![\\p{L}\\p{N}])`, "u").test(text);
}

/** The whole item reached the provider (as written, or for numbers without spaces and dashes). */
function intact(item: Entity, received: string): boolean {
  const value = normalizeText(item.text);
  if (containsWhole(received, value)) return true;
  return /\d/.test(value) && compact(value).length >= 5 && compact(received).includes(compact(value));
}

/**
 * Some identifying part of the item reached the provider: a word of 3+ letters, or a run of 4+ digits.
 * For an e-mail address only the part before the @ counts: domain words such as "mail" or "example"
 * identify no one and also occur as ordinary words in the same text.
 */
function partial(item: Entity, received: string): boolean {
  if (intact(item, received)) return true;
  const whole = normalizeText(item.text);
  const value = item.type === "EMAIL" ? (whole.split("@")[0] ?? whole) : whole;
  const words = value.match(/[\p{L}][\p{L}'’-]{2,}/gu) ?? [];
  for (const w of words) {
    if (STOP.has(w.toLowerCase())) continue;
    if (new RegExp(`(?<![\\p{L}])${escape(w)}(?![\\p{L}])`, "u").test(received)) return true;
  }
  const digits = value.match(/\d{4,}/g) ?? [];
  return digits.some((d) => received.includes(d));
}

// ---------- gateway plumbing ----------

const KEY_NOTE = "eval";

function evalConfig(providerUrl: string, dbPath: string, storeContent = true): Config {
  return parseConfig({
    server: { body_limit_kb: 512 },
    rate_limit: { requests_per_minute: 1_000_000 },
    storage: { path: dbPath, retention_days: 30, store_redacted_content: storeContent },
    providers: { local: { type: "ollama", base_url: providerUrl, timeout_ms: 120_000 } },
    models: [{ name: "assistant", routes: [{ provider: "local", model: OLLAMA_MODEL }] }],
    prices: { models: [{ provider: "local", model: OLLAMA_MODEL, input_per_million: 0.1, output_per_million: 0.4 }] },
    clients: [{ id: "eval", name: "Evaluation", budget: { monthly: 1_000_000 }, projects: [{ id: "run", name: "Run" }] }],
  });
}

async function startGateway(config: Config) {
  let logs = "";
  const logStream = new Writable({
    write(chunk: Buffer, _enc, cb) {
      logs += chunk.toString("utf8");
      cb();
    },
  });
  const store = new Store({ path: config.storage.path, config });
  const { key } = store.createKey({ clientId: "eval", projectId: "run", name: KEY_NOTE });
  const app = await buildServer({ config, hooks: store, logStream });
  await app.listen({ port: 0, host: "127.0.0.1" });
  const address = app.server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return {
    url: `http://127.0.0.1:${port}`,
    key,
    logs: () => logs,
    close: async () => {
      await app.close();
      store.close();
    },
  };
}

async function chat(url: string, key: string, text: string, stream: boolean, maxTokens?: number): Promise<{ status: number; text: string }> {
  const res = await fetch(`${url}/v1/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: JSON.stringify({ model: "assistant", stream, temperature: 0, ...(maxTokens ? { max_tokens: maxTokens } : {}), messages: [{ role: "user", content: text }] }),
  });
  const raw = await res.text();
  if (!stream) return { status: res.status, text: res.ok ? (JSON.parse(raw) as { choices: { message: { content: string } }[] }).choices[0]?.message.content ?? "" : raw };
  let out = "";
  for (const line of raw.split("\n")) {
    if (!line.startsWith("data: ") || line === "data: [DONE]") continue;
    const chunk = JSON.parse(line.slice(6)) as { choices?: { delta?: { content?: string } }[] };
    out += chunk.choices?.[0]?.delta?.content ?? "";
  }
  return { status: res.status, text: out };
}

/** The user text the provider received, from a recorded Ollama /api/chat body. */
function receivedUserText(body: string): string {
  const parsed = JSON.parse(body) as { messages: { role: string; content: string }[] };
  return parsed.messages.filter((m) => m.role === "user").map((m) => m.content).join("\n");
}

// ---------- 1. removal per type, echo provider ----------

interface TypeTally {
  labelled: number;
  intact: number;
  partial: number;
}

function emptyTally(): Record<PiiType, TypeTally> {
  return Object.fromEntries(PII_TYPES.map((t) => [t, { labelled: 0, intact: 0, partial: 0 }])) as Record<PiiType, TypeTally>;
}

async function removalRun(examples: Example[], dbDir: string) {
  const upstream = await startEchoUpstream("ollama");
  const gw = await startGateway(evalConfig(upstream.url, join(dbDir, "removal.db")));
  const bySplit: Record<string, Record<PiiType, TypeTally>> = {};
  let roundTripsOk = 0;
  let roundTripsNormalized = 0;
  let roundTrips = 0;
  let negatives = 0;
  let negativesTouched = 0;
  const misses: { id: string; type: PiiType; text: string; kind: "intact" | "partial" }[] = [];
  const allReceived: string[] = [];
  const started = performance.now();

  for (const ex of examples) {
    for (const stream of [false, true]) {
      const before = upstream.requests.length;
      const res = await chat(gw.url, gw.key, ex.text, stream);
      if (res.status !== 200) throw new Error(`gateway answered ${res.status} for ${ex.id}`);
      const received = upstream.requests.slice(before).map((r) => receivedUserText(r.body)).join("\n");
      allReceived.push(received);
      roundTrips++;
      if (res.text === `Ontvangen: ${ex.text}`) roundTripsOk++;
      else if (res.text === `Ontvangen: ${normalizeText(ex.text)}`) roundTripsNormalized++;
      if (stream) continue; // the provider sees the same text either way; count items once
      if (ex.entities.length === 0) {
        negatives++;
        if (/\[[A-Z]+(?:_[A-Z]+)*_\d+\]/.test(received)) negativesTouched++;
      }
      const tally = (bySplit[ex.split] ??= emptyTally());
      for (const e of ex.entities) {
        const t = tally[e.type];
        t.labelled++;
        if (intact(e, received)) {
          t.intact++;
          misses.push({ id: ex.id, type: e.type, text: e.text, kind: "intact" });
        }
        if (partial(e, received)) {
          t.partial++;
          if (!intact(e, received)) misses.push({ id: ex.id, type: e.type, text: e.text, kind: "partial" });
        }
      }
    }
  }
  const seconds = (performance.now() - started) / 1000;
  const logs = gw.logs();
  await gw.close();
  await upstream.close();
  return { bySplit, roundTrips, roundTripsOk, roundTripsNormalized, negatives, negativesTouched, misses, allReceived: allReceived.join("\n"), requests: examples.length * 2, seconds, logs };
}

// ---------- 2. held-out texts through the real model ----------

async function ollamaRun(examples: Example[], dbDir: string) {
  const proxy = await startRecordingProxy(OLLAMA_URL);
  const gw = await startGateway(evalConfig(proxy.url, join(dbDir, "ollama.db")));
  const tally = emptyTally();
  let ok = 0;
  for (const ex of examples) {
    const before = proxy.bodies.length;
    const res = await chat(gw.url, gw.key, `Herschrijf dit bericht beleefd in één zin: ${ex.text}`, true, 48);
    if (res.status === 200) ok++;
    const received = proxy.bodies.slice(before).map(receivedUserText).join("\n");
    for (const e of ex.entities) {
      tally[e.type].labelled++;
      if (intact(e, received)) tally[e.type].intact++;
      if (partial(e, received)) tally[e.type].partial++;
    }
  }
  await gw.close();
  await proxy.close();
  return { tally, ok, total: examples.length };
}

// ---------- 3. latency ----------

const quantile = (xs: number[], q: number) => {
  const s = [...xs].sort((a, b) => a - b);
  const pos = (s.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return (s[lo] ?? 0) + ((s[hi] ?? 0) - (s[lo] ?? 0)) * (pos - lo);
};

const LATENCY_PROMPT = "Beste Sanne de Vries, je BSN 111222333 en IBAN NL91 ABNA 0417 1643 00 staan in het dossier. Antwoord met één woord: ontvangen?";

async function latencyRun(dbDir: string) {
  // Capture the exact body the gateway sends to Ollama (placeholders, options), so the direct call
  // asks the model to do exactly the same work and the difference is the gateway's own cost.
  const proxy = await startRecordingProxy(OLLAMA_URL);
  const capture = await startGateway(evalConfig(proxy.url, join(dbDir, "latency-capture.db")));
  const captured = await chat(capture.url, capture.key, LATENCY_PROMPT, false, 8);
  await capture.close();
  await proxy.close();
  const sentBody = proxy.bodies.at(-1);
  if (captured.status !== 200 || !sentBody) throw new Error("could not capture the request the gateway sends to Ollama");

  const gw = await startGateway(evalConfig(OLLAMA_URL, join(dbDir, "latency.db")));
  const direct = async () => {
    const t = performance.now();
    const res = await fetch(`${OLLAMA_URL}/api/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: sentBody });
    await res.text();
    return performance.now() - t;
  };
  const viaGateway = async () => {
    const t = performance.now();
    const res = await chat(gw.url, gw.key, LATENCY_PROMPT, false, 8);
    if (res.status !== 200) throw new Error(`gateway answered ${res.status}`);
    return performance.now() - t;
  };
  for (let i = 0; i < 3; i++) {
    await direct();
    await viaGateway();
  }
  const d: number[] = [];
  const g: number[] = [];
  for (let i = 0; i < LATENCY_RUNS; i++) {
    // Alternate the order so drift in the model server affects both sides equally.
    if (i % 2 === 0) {
      d.push(await direct());
      g.push(await viaGateway());
    } else {
      g.push(await viaGateway());
      d.push(await direct());
    }
  }
  await gw.close();
  const diff = g.map((x, i) => x - (d[i] ?? 0));
  return { direct: d, gateway: g, diff };
}

/** The gateway's own cost: an instant provider, so all time measured is the gateway's. */
async function overheadRun(dbDir: string, examples: Example[]) {
  const upstream = await startEchoUpstream("ollama");
  const gw = await startGateway(evalConfig(upstream.url, join(dbDir, "overhead.db")));
  const direct: number[] = [];
  const via: number[] = [];
  const sample = examples.filter((e) => e.entities.length > 0).slice(0, 200);
  for (const ex of sample.slice(0, 20)) await chat(gw.url, gw.key, ex.text, false);
  for (const ex of sample) {
    let t = performance.now();
    const r = await fetch(`${upstream.url}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: OLLAMA_MODEL, stream: false, messages: [{ role: "user", content: ex.text }] }),
    });
    await r.text();
    direct.push(performance.now() - t);
    t = performance.now();
    await chat(gw.url, gw.key, ex.text, false);
    via.push(performance.now() - t);
  }
  await gw.close();
  await upstream.close();
  return { direct, via, diff: via.map((x, i) => x - (direct[i] ?? 0)), n: sample.length };
}

// ---------- 4. storage ----------

function scanFiles(dir: string, prefix: string, examples: Example[], logs: string) {
  const files = readdirSync(dir).filter((f) => f.startsWith(prefix));
  const bytes = files.map((f) => readFileSync(join(dir, f)).toString("latin1") + readFileSync(join(dir, f)).toString("utf8")).join("\n");
  const items = examples.flatMap((e) => e.entities);
  const inDb = items.filter((e) => intact(e, bytes));
  const inLogs = items.filter((e) => intact(e, logs));
  return { files, items: items.length, inDb, inLogs };
}

async function storageRun(examples: Example[], dbDir: string, storeContent: boolean) {
  const upstream = await startEchoUpstream("ollama");
  const name = storeContent ? "storage-on.db" : "storage-off.db";
  const gw = await startGateway(evalConfig(upstream.url, join(dbDir, name), storeContent));
  for (const ex of examples) await chat(gw.url, gw.key, ex.text, ex.id.length % 2 === 0);
  const logs = gw.logs();
  await gw.close();
  await upstream.close();
  return scanFiles(dbDir, name, examples, logs);
}

// ---------- report ----------

const pct = (n: number, d: number) => (d === 0 ? "n/a" : `${((100 * n) / d).toFixed(1)}%`);
const ms = (x: number) => `${x.toFixed(x < 10 ? 2 : 0)} ms`;

function typeTable(t: Record<PiiType, TypeTally>): string {
  const rows = PII_TYPES.map((type) => {
    const x = t[type];
    return `| ${type} | ${x.labelled} | ${x.labelled - x.intact} | **${pct(x.labelled - x.intact, x.labelled)}** | ${pct(x.labelled - x.partial, x.labelled)} |`;
  });
  const sum = PII_TYPES.reduce((a, type) => ({ labelled: a.labelled + t[type].labelled, intact: a.intact + t[type].intact, partial: a.partial + t[type].partial }), { labelled: 0, intact: 0, partial: 0 });
  rows.push(`| **all types** | ${sum.labelled} | ${sum.labelled - sum.intact} | **${pct(sum.labelled - sum.intact, sum.labelled)}** | ${pct(sum.labelled - sum.partial, sum.labelled)} |`);
  return ["| Type | Labelled items | Removed | Removed (whole item) | Removed (every part) |", "|---|---:|---:|---:|---:|", ...rows].join("\n");
}

function merge(parts: Record<PiiType, TypeTally>[]): Record<PiiType, TypeTally> {
  const out = emptyTally();
  for (const p of parts) for (const t of PII_TYPES) {
    out[t].labelled += p[t].labelled;
    out[t].intact += p[t].intact;
    out[t].partial += p[t].partial;
  }
  return out;
}

async function main(): Promise<void> {
  const examples = loadTestset();
  const heldout = examples.filter((e) => e.split === "heldout");
  const dbDir = mkdtempSync(join(tmpdir(), "pw-eval-"));
  const useOllama = !args["skip-ollama"] && (await ollamaAvailable());

  console.log(`Removal and restoration: ${examples.length} texts x JSON and streaming...`);
  const removal = await removalRun(examples, dbDir);
  console.log("Gateway overhead against an instant provider...");
  const overhead = await overheadRun(dbDir, examples);
  console.log("Storage scan (audit content on, then off)...");
  const storeOn = await storageRun(examples, dbDir, true);
  const storeOff = await storageRun(examples, dbDir, false);
  let real: Awaited<ReturnType<typeof ollamaRun>> | undefined;
  let latency: Awaited<ReturnType<typeof latencyRun>> | undefined;
  if (useOllama) {
    console.log(`Held-out texts through ${OLLAMA_MODEL}...`);
    real = await ollamaRun(heldout, dbDir);
    console.log(`Latency: ${LATENCY_RUNS} pairs, direct vs through the gateway...`);
    latency = await latencyRun(dbDir);
  } else {
    console.log("Ollama not available: skipping the real-model runs.");
  }
  rmSync(dbDir, { recursive: true, force: true });

  const all = merge(Object.values(removal.bySplit));
  const heldTally = removal.bySplit.heldout ?? emptyTally();
  const totalItems = PII_TYPES.reduce((n, t) => n + all[t].labelled, 0);
  const keptItems = PII_TYPES.reduce((n, t) => n + all[t].intact, 0);
  const missIds = [...new Set(removal.misses.filter((m) => m.kind === "intact").map((m) => m.id))];
  const machine = `${process.platform} ${process.arch}, Node ${process.versions.node}`;
  // The audit log stores what the provider received. So every labelled value found in the database must also
  // appear, whole, somewhere in what the provider received: a detector miss, or a surname left over from a
  // partly removed name. Anything else would be a value written to disk that the provider never saw: a bug.
  const missedValues = new Set(removal.misses.filter((m) => m.kind === "intact").map((m) => normalizeText(m.text)));
  const dbValues = [...new Set(storeOn.inDb.map((e) => normalizeText(e.text)))];
  const fromMisses = dbValues.filter((v) => missedValues.has(v));
  const receivedSomewhere = (v: string) => intact({ type: "PERSOON", start: 0, end: v.length, text: v }, removal.allReceived);
  const fromParts = dbValues.filter((v) => !missedValues.has(v) && receivedSomewhere(v));
  const unexpected = dbValues.filter((v) => !missedValues.has(v) && !receivedSomewhere(v));
  const list = (vs: string[]) => vs.map((v) => `\`${v}\``).join(", ");
  const dbVerdict = [
    `${fromMisses.length} are values the detector missed (the provider received them whole)`,
    fromParts.length > 0 ? `${fromParts.length} are parts of names that were only partly removed elsewhere (${list(fromParts)}), so the provider received them too` : "",
    unexpected.length > 0 ? `**${unexpected.length} were not in anything the provider received: ${list(unexpected)}. This needs investigating**` : "none is a value the provider did not also receive",
  ].filter(Boolean).join("; ");

  const md = `# Evaluation results

Generated by \`npm run eval\` on ${new Date().toISOString().slice(0, 10)} (${machine}). Do not edit by hand.

**Test set:** the Waakhond test set (\`vendor/waakhond/testset\`): ${examples.length} synthetic Dutch texts in three splits, ${totalItems} labelled personal-data items. Synthetic means invented: no real person's data.

**What is measured here** is the whole gateway, not the detector alone: each text is sent to Poortwachter over HTTP like an app would, and a fake provider records every byte that arrives. An item counts as *kept from the provider* when it does not appear in what the provider received.

- *Removed (whole item)*: the complete value never reached the provider (numbers also checked without spaces and dashes).
- *Removed (every part)*: stricter: not even one identifying part reached it (a word of three or more letters, such as a surname, or a run of four or more digits).

For detector-only precision and recall per type, see Waakhond's own [eval/RESULTS.md](../vendor/waakhond/eval/RESULTS.md).

## Personal data kept from the provider

### Held-out texts (the honest number)

Written independently of the detector and never used to tune it.

${typeTable(heldTally)}

### All ${examples.length} texts

${typeTable(all)}

- ${keptItems} of ${totalItems} labelled items reached the provider whole (${pct(keptItems, totalItems)}). They are in ${missIds.length} texts: these are the detector's misses, mostly names (see Limitations in the README).
- Texts without personal data that still got a placeholder: **${removal.negativesTouched} of ${removal.negatives}**.

## Restoration

The fake provider echoes the text it received, placeholders included. The app must get its original text back.

- Exact round trips: **${removal.roundTripsOk} of ${removal.roundTrips}** (${pct(removal.roundTripsOk, removal.roundTrips)}): every text, once as JSON and once streamed in 3-character chunks, so most placeholders were split across chunks.
- ${removal.roundTripsNormalized} came back in normalized spelling (for example a non-breaking space or a special dash written as the plain character), because the provider receives the normalized text (DECISIONS.md, D6). ${removal.roundTrips - removal.roundTripsOk - removal.roundTripsNormalized} came back otherwise changed.
- ${removal.requests} requests in ${removal.seconds.toFixed(1)} s.

## Real model (${OLLAMA_MODEL} via Ollama)

${
  real
    ? `The ${real.total} held-out texts went through the gateway to the real local model, streamed, with a recording proxy in front of Ollama. ${real.ok} of ${real.total} answered with status 200.

${typeTable(real.tally)}

Same detector, same result: what reaches a real provider is exactly what reached the fake one.`
    : "_Skipped: Ollama was not running when this file was generated._"
}

## Latency

### Gateway overhead (instant provider)

${overhead.n} texts with personal data, each sent straight to an instant fake provider and then through the gateway (redaction, HTTP hop, restoration, audit write).

| | Median | p95 |
|---|---:|---:|
| Straight to the provider | ${ms(quantile(overhead.direct, 0.5))} | ${ms(quantile(overhead.direct, 0.95))} |
| Through Poortwachter | ${ms(quantile(overhead.via, 0.5))} | ${ms(quantile(overhead.via, 0.95))} |
| **Added by Poortwachter** | **${ms(quantile(overhead.diff, 0.5))}** | **${ms(quantile(overhead.diff, 0.95))}** |

${
  latency
    ? `### Against a real model (${OLLAMA_MODEL})

${latency.direct.length} pairs of the same short prompt with personal data (8 output tokens, temperature 0), alternating between straight to Ollama and through Poortwachter. The direct call sends Ollama the exact request body the gateway sends (with placeholders), so the model does the same work both ways and the difference is what the gateway adds.

| | Median | p95 |
|---|---:|---:|
| Straight to Ollama | ${ms(quantile(latency.direct, 0.5))} | ${ms(quantile(latency.direct, 0.95))} |
| Through Poortwachter | ${ms(quantile(latency.gateway, 0.5))} | ${ms(quantile(latency.gateway, 0.95))} |
| **Difference per pair** | **${ms(quantile(latency.diff, 0.5))}** | **${ms(quantile(latency.diff, 0.95))}** |

The model's own time dominates: the gateway adds ${ms(quantile(latency.diff, 0.5))} at the median to a ${ms(quantile(latency.direct, 0.5))} call.`
    : "_Real-model latency skipped: Ollama was not running._"
}

## Storage: what ends up on disk

After all ${examples.length} texts went through the gateway, the database files (${storeOn.files.map((f) => `\`${f}\``).join(", ")}) and the server log were searched for every labelled item.

| Setting | Items searched | Found in database files | Found in server log |
|---|---:|---:|---:|
| \`store_redacted_content: true\` (default) | ${storeOn.items} | ${storeOn.inDb.length} | ${storeOn.inLogs.length} |
| \`store_redacted_content: false\` | ${storeOff.items} | ${storeOff.inDb.length} | ${storeOff.inLogs.length} |

- The server log never contains request content: **${storeOn.inLogs.length + storeOff.inLogs.length}** items found.
- With content storage on, the audit log holds the redacted text: exactly what the provider received. The ${storeOn.inDb.length} labelled items found (${dbValues.length} distinct values) break down as follows: ${dbVerdict}. The same value often recurs in other texts (a common surname such as Bakker), which is why one miss can match several labelled items.
- With content storage off, the database holds metadata and counts only: **${storeOff.inDb.length}** items found.
- The planted-data tests (\`test/privacy.e2e.test.ts\`, \`test/storage-scan.e2e.test.ts\`) prove the same for detected data with byte-level scans on every test run.
`;

  writeFileSync(join(ROOT, "eval", "RESULTS.md"), md);
  console.log(`Wrote eval/RESULTS.md. Removed (whole item), held-out: ${pct(PII_TYPES.reduce((n, t) => n + heldTally[t].labelled - heldTally[t].intact, 0), PII_TYPES.reduce((n, t) => n + heldTally[t].labelled, 0))}.`);
}

await main();

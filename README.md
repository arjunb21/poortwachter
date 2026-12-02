# Poortwachter

**An open-source AI gateway that keeps Dutch personal data away from AI providers, and tracks cost, budgets and an audit log per client.**

Apps send their AI requests to Poortwachter instead of straight to OpenAI or Anthropic. Poortwachter replaces names, BSNs, IBANs, phone numbers, addresses and other Dutch personal data with placeholders such as `[PERSOON_1]`, sends that to the provider, and puts the real values back into the answer, also while it streams. Along the way it books the cost per client and project, stops a client at its budget, fails over to the next provider when one is down, and writes an audit log that never contains the real values.

![The Poortwachter dashboard: budgets per client, personal data removed per type, cost per project, and recent requests as a departure board](docs/dashboard.png)

<sub>Screenshot of `npm run demo`: synthetic data for invented companies, labelled "Demo data".</sub>

## Why

Dutch companies and agencies want to use AI, and the AVG (GDPR) asks them to minimise the personal data they share with others. In practice, a support bot or HR assistant sends whatever is in the conversation: names, BSNs, bank numbers. Poortwachter makes "the provider never saw it" the default for every app at once, instead of a rule each app has to remember. And because every call passes through one place, that is also where cost, budgets and the audit trail live.

It reuses the detector from [Waakhond](https://github.com/arjunb21/waakhond), my browser extension that does the same for people typing into ChatGPT and Claude.

## How it works

```mermaid
flowchart LR
    App["App<br/>(OpenAI or Anthropic SDK)"] -- "virtual key<br/>real text" --> PW
    subgraph PW["Poortwachter"]
        direction TB
        A["1. Key → client, project"] --> B["2. Size, rate limit, budget"]
        B --> C["3. Normalize, detect,<br/>replace with placeholders"]
        C --> D["4. Route + failover"]
        D --> E["5. Restore placeholders<br/>(also mid-stream)"]
        E --> F[("6. SQLite: cost, counts,<br/>redacted audit log")]
    end
    D -- "placeholders only" --> P1["Provider 1<br/>e.g. OpenAI"]
    D -. "if provider 1 is down" .-> P2["Provider 2<br/>e.g. local Ollama"]
    PW -- "real text restored" --> App
    Admin["Admin"] -- "admin token" --> Dash["/dashboard/"]
    F --> Dash
```

A plain-language walk through every step is in [EXPLAINED.md](EXPLAINED.md); the reasoning behind each choice is in [DECISIONS.md](DECISIONS.md).

**Features**

- **Personal data out, real values back.** BSN (elfproef), IBAN (mod-97), names, phone numbers, e-mail addresses, street addresses, postcodes and dates of birth. Placeholders split across stream chunks are restored correctly.
- **OpenAI- and Anthropic-compatible**, including streaming (SSE). Providers: Ollama, OpenAI and Anthropic.
- **Virtual keys** per client and project, stored as hashes. Provider keys come only from environment variables.
- **Cost and budgets** per client and project, from prices you configure. A warning header at a set percentage, and a hard stop (402) at the limit.
- **Failover** to the next provider when one is unreachable, times out or answers with a server error.
- **Audit log** of every chat request from a known key, refusals for budget, model and input length included, with metadata and redacted content only, deleted after a retention period.
- **Dashboard** with budgets, items removed per type, cost per project and recent requests.
- One YAML config file, SQLite storage, request size and rate limits, safe error messages. An optional Dockerfile.

## Quick start

Needs Node 24.2 or later (developed on Node 26) and, for a fully local setup, [Ollama](https://ollama.com).

```bash
git clone --recurse-submodules https://github.com/arjunb21/poortwachter.git
```

```bash
cd poortwachter && npm ci
```

```bash
ollama pull gemma4:e2b
```

```bash
cp poortwachter.example.yaml poortwachter.yaml
```

Edit `poortwachter.yaml`: your providers, models, prices and clients. Then create a key for an app and start the gateway:

```bash
npm run keys -- create --client acme --project support-bot
```

```bash
npm start
```

The key is printed once; give it to the app. To turn on the dashboard, set an admin token of at least 16 characters before starting:

```bash
export POORTWACHTER_ADMIN_TOKEN="$(openssl rand -hex 24)"
```

**Just want to look?** `npm run demo` starts a gateway with six months of invented data and prints the dashboard address and a fresh admin token (or uses the one in `POORTWACHTER_ADMIN_TOKEN` without printing it). If Ollama is running, it also sends a few live requests through it.

## Switch an app over: one line

Point the SDK's base URL at Poortwachter and use the Poortwachter key. Nothing else in the app changes.

```ts
// OpenAI SDK
const client = new OpenAI({ baseURL: "http://127.0.0.1:8787/v1", apiKey: process.env.POORTWACHTER_KEY });

// Anthropic SDK
const client = new Anthropic({ baseURL: "http://127.0.0.1:8787", apiKey: process.env.POORTWACHTER_KEY });
```

```python
# Python
client = OpenAI(base_url="http://127.0.0.1:8787/v1", api_key=os.environ["POORTWACHTER_KEY"])
```

The `model` field is one of the model names in your config (such as `assistant`); Poortwachter decides which provider and model answer it. Chat responses carry `x-poortwachter-request-id`; once the text has been checked they also carry `x-poortwachter-redactions` (for example `PERSOON=1,BSN=1`), and `x-poortwachter-budget-warning` once a budget passes its warning level.

## Results

Measured with `npm run eval` on an Apple silicon Mac (darwin arm64, Node 26.12.1), on 2026-12-02. Full tables, method and caveats: [eval/RESULTS.md](eval/RESULTS.md).

**Personal data kept from the provider**, on Waakhond's 100 held-out texts (written independently, never used for tuning), measured on what actually arrived at the provider:

| Type | Labelled items | Removed | Removed (whole item) | Removed (every part) |
|---|---:|---:|---:|---:|
| PERSOON | 98 | 93 | **94.9%** | 92.9% |
| BSN | 11 | 11 | **100.0%** | 100.0% |
| IBAN | 15 | 15 | **100.0%** | 100.0% |
| EMAIL | 13 | 13 | **100.0%** | 100.0% |
| TELEFOON | 26 | 24 | **92.3%** | 92.3% |
| POSTCODE | 12 | 11 | **91.7%** | 91.7% |
| ADRES | 19 | 19 | **100.0%** | 94.7% |
| GEBOORTEDATUM | 12 | 11 | **91.7%** | 91.7% |
| **all types** | 206 | 197 | **95.6%** | 94.2% |

On all 600 texts: 97.2% (1,269 of 1,305). Only 1 of 137 texts without personal data got a placeholder. The same held-out texts sent to a real local model (`gemma4:e2b` via Ollama) give the identical result.

**Restoration:** every text was sent once as JSON and once streamed in 3-character chunks, so most placeholders were split across chunks. 1,180 of 1,200 came back byte for byte; the other 20 came back in normalized spelling (a plain space or hyphen where the original had a special one), and none otherwise changed.

**Latency:** the gateway adds 0.29 ms at the median (p95 0.53 ms) against an instant provider: redaction, the extra HTTP hop, restoration and the audit write. Against the real local model, with the same request body both ways, it adds 1.6 ms to a 33 ms call.

**Storage:** after all 600 texts, the server log contained 0 labelled items. With `store_redacted_content: false` the database contained 0. With it on (the default), every labelled value found in the database also appeared somewhere in what the provider received (the detector's misses). Nothing the provider never saw was written to disk.

## Limitations

Read these before relying on it.

- **The detector misses some names.** It works from rules and name lists, not a language model. A name it does not recognise, especially an uncommon one without a cue such as "mevrouw" or "Beste", goes to the provider as written, and into the audit log as written. On the held-out texts that was 5 of 98 names sent whole and 7 at least partly (a surname left next to a placeholder), plus 2 of 26 phone numbers, 1 postcode and 1 date of birth. Structured numbers (BSN, IBAN) are far more reliable than names.
- **Only the types listed above.** Other identifiers (licence plates, passport numbers, customer numbers, medical details) are not detected.
- **Budget overshoot under concurrency.** The budget is checked before a call and the cost is booked after it, so calls running at the same time can together go over the budget by their combined output. When apps do not set `max_tokens`, that output is limited only by the model. The overshoot is recorded, and the next call is refused.
- **Normalized text.** Text is normalized (Unicode NFKC, plain spaces and hyphens, invisible characters removed) before checking, and the provider receives that version. Restored values come back in that spelling.
- **Input size.** Texts over `privacy.max_input_chars` (100,000 by default) are refused, because the detector slows down sharply on texts with very many hits.
- **Failed logins are not rate-limited per IP** on the API endpoints (the dashboard's are). Put a reverse proxy with IP limits in front when the gateway is reachable from outside.
- **Placeholders come back wherever the model writes them.** If a model is tricked by text it is summarising into writing `[BSN_1]` inside a link or image address, the app receives the real BSN there. Treat model output as untrusted when you render it, as you would without Poortwachter.
- **Rate-limited and oversized requests are not in the audit log.** Requests refused before they reach the gateway's handler (wrong key, rate limit, a body over `body_limit_kb`) appear only in the server log, as method, path and status.
- **Text only.** Images, audio, files and tool calls are refused with a clear error rather than passed through unchecked.
- **One machine.** SQLite and in-memory rate limits assume one gateway process.
- **Prices are yours.** Cost uses the prices in your config, not provider invoices.

## Privacy statement

- Poortwachter runs on your own machine or server. It sends nothing anywhere except to the providers you configure.
- The real values found in a request are held in memory for the duration of that one request, to put them back in the answer. They are never written to disk, the database or the logs.
- The audit log holds metadata and the redacted text, exactly as the provider received it. Set `store_redacted_content: false` to keep metadata and counts only. Rows are deleted after `retention_days`, with SQLite secure delete.
- The server log holds request metadata (method, path, status, timing), never request content.
- Provider keys are read from environment variables and never stored or logged. App keys are stored as SHA-256 hashes.
- What it cannot promise: anything the detector misses reaches the provider and the audit log (see Limitations).

## Deployment and HTTPS

Poortwachter listens on `127.0.0.1:8787` and speaks plain HTTP. Keep it that way, and for access from other machines put a reverse proxy with TLS in front, for example Caddy:

```text
gateway.example.nl {
    reverse_proxy 127.0.0.1:8787
}
```

- Set `server.trust_proxy` to the proxy's address, for example `["127.0.0.1"]` when Caddy runs on the same machine. The gateway then reads each client's own IP from the proxy, so the dashboard's limit on wrong admin tokens applies per client: without it, all clients share the proxy's IP and ten wrong guesses from anyone lock the admin out for a minute. `true` is refused, because it would believe any sender's `X-Forwarded-For`.
- Limit requests per IP at the proxy as well; the gateway's own limit is per key.
- An `openai` or `anthropic` provider with a custom `base_url` (a self-hosted model, a company proxy) must name its own `api_key_env`, so the real OpenAI or Anthropic key is never sent to it by accident, and must use https unless it runs on the same machine.
- Keep the dashboard on an internal network or behind your single sign-on if you can. It has its own token, but it shows every client's costs.
- Back up the database file (`storage.path`). It holds keys (as hashes), usage and the audit log.

**Docker (optional).** A `Dockerfile` and `docker-compose.yml` are included. The compose setup publishes the port on `127.0.0.1` only, runs as a non-root user on a read-only filesystem, stores data in a volume, and reaches Ollama on the host:

```bash
cp .env.example .env
```

```bash
docker compose up -d --build
```

Its config is `docker/poortwachter.yaml`. Create keys with `docker compose exec poortwachter node --conditions=source src/cli.ts keys create --client acme --project support-bot --config /config/poortwachter.yaml`. CI builds the image and checks that it starts.

## Commands

| Command | What it does |
|---|---|
| `npm start` | Start the gateway (`poortwachter serve`). |
| `npm run keys -- create --client <id> --project <id> [--name <label>]` | Create a key; it is shown once. |
| `npm run keys -- list` / `revoke <key-id>` | List keys (without the secret), or revoke one. |
| `npm run demo` | A gateway and dashboard with invented data. |
| `npm run eval` | The end-to-end measurement; writes `eval/RESULTS.md`. |
| `npm run check` | Lint, type check and all tests. |

`npm start` and `npm run keys` take `--config <file>` (default `poortwachter.yaml`). The demo uses its own config in `demo/`.

## Development

- No build step: Node runs the TypeScript sources directly.
- The detector is a git submodule at `vendor/waakhond`, pinned to one commit. After cloning without `--recurse-submodules`, run `git submodule update --init`.
- Tests that use a real model need Ollama with `gemma4:e2b`; they are skipped when it is not running. No test needs a provider key, and none sends anything outside this machine.
- [PROGRESS.md](PROGRESS.md) is the build log; [DESIGN.md](DESIGN.md) describes the dashboard's design system.

## Licence

MIT. See [LICENSE](LICENSE). The bundled Fira Sans font is under the SIL Open Font License (`src/dashboard/public/fonts/OFL.txt`).

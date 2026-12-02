# Decisions

Each entry: what was decided, what else was considered, and why. Written so it can be explained in an interview.

---

## D1. A gateway that apps point at, not a library they import

**Decided:** Poortwachter is a separate HTTP service with OpenAI-compatible (`/v1/chat/completions`) and Anthropic-compatible (`/v1/messages`) endpoints. An app switches to it by changing one line: the SDK's base URL, plus a Poortwachter key in place of the provider key.

**Alternatives:** an SDK wrapper per language; a proxy that only logs; a browser extension (that is [Waakhond](https://github.com/arjunb21/waakhond), for people typing into chat sites).

**Why:**
- A company's AI calls come from many apps in many languages. One gateway protects all of them; a library protects only the apps that remember to use it.
- The provider keys stay on the gateway. Apps get virtual keys, so a leaked app key cannot run up an OpenAI bill directly, and it can be revoked on its own.
- Cost, budgets and the audit log need one place that sees every call. A gateway is that place.

## D2. Reuse the Waakhond detector as a pinned git submodule

**Decided:** the detector from Waakhond is included at `vendor/waakhond` as a git submodule pinned to one commit, and installed as `@waakhond/detector` from that folder.

**Alternatives:** publish the detector to npm; copy its source into this repository; write a new detector.

**Why:**
- One detector, one test set, one set of numbers. A fix in Waakhond reaches Poortwachter by moving the pin, and the pin makes the version explicit in review.
- Publishing to npm adds a release process and a supply-chain surface for no gain while there is one consumer.
- A copy would drift. A new detector would need its own honest evaluation, which Waakhond already has (three splits, held-out set never used for tuning).

## D3. Node runs the TypeScript directly; no build step

**Decided:** Node 26 strips the types at load time (`node --conditions=source src/cli.ts`). The `source` condition makes the detector resolve to its TypeScript sources too.

**Alternatives:** compile with `tsc` to `dist/`; bundle with esbuild.

**Why:** what runs is exactly what is reviewed, there is no `dist/` that can go stale, and the Docker image needs no build stage. `tsc` still runs in CI as a type check. The cost: only erasable TypeScript syntax is allowed (no enums, no parameter properties), which the lint and `tsconfig` settings enforce.

## D4. Few dependencies: Fastify, zod, yaml, and Node's own SQLite

**Decided:** four runtime dependencies (the detector, Fastify, zod, yaml). The database is `node:sqlite`, built into Node.

**Alternatives:** Express; `better-sqlite3`; Postgres; an ORM.

**Why:**
- A privacy tool should have a small supply chain. `node:sqlite` needs no native build, so installs are reproducible and the Docker image is plain.
- SQLite fits a gateway that one organisation runs on one machine: no separate server, and the data stays in one file that retention and `secure_delete` can control.
- Fastify gives request size limits, timeouts and schema-free speed without much code. zod turns one YAML file into a typed config, with clear errors for mistakes.

## D5. Placeholders per request, restored while streaming

**Decided:** every request is pseudonymised on its own: `[PERSOON_1]`, `[BSN_1]`, and so on, numbered per request. The mapping lives only in memory for that request. Replies are restored as they stream: a placeholder split over chunks (`[PERS` + `OON_1]`) is held back until it is complete.

**Alternatives:** delete personal data instead of replacing it; keep a lasting mapping in the database; buffer the whole reply before restoring.

**Why:**
- Deleting breaks the answer ("Beste ," instead of "Beste [PERSOON_1],"); placeholders keep the meaning, so the model can still write a useful reply.
- A lasting mapping would be a database of real personal data next to the placeholders: exactly what must never be written. Per-request mappings disappear when the request ends.
- Buffering whole replies would remove streaming, which apps rely on. The restorer holds back only the shortest tail that could still become a placeholder, and a property test checks it against thousands of random chunk splits.

## D6. Text is normalized before checking, and the provider receives the normalized text

**Decided:** before detection, text goes through Unicode NFKC, all Unicode spaces become a plain space, all dash forms become `-`, and invisible characters are removed. The provider receives this normalized text.

**Alternatives:** detect on a normalized copy but send the original; no normalization.

**Why:** the security review showed that a BSN written with full-width digits, or an IBAN with zero-width spaces between its characters, slipped past the detector. Detecting on a copy and sending the original would map positions between two different strings, and every bug there would leak data. Sending what was checked is the only version that is safe by construction. The cost: the restored reply uses the normalized spelling (an ordinary hyphen instead of a non-breaking one).

## D7. Input length is capped

**Decided:** `privacy.max_input_chars` (default 100,000, measured after normalization) refuses longer input with 413.

**Alternatives:** no limit; only the HTTP body limit.

**Why:** Waakhond's overlap step is quadratic in the number of hits, so a crafted text full of number-like strings could hold the CPU for seconds. The body limit counts bytes, not hits. The real fix belongs in Waakhond (a sorted sweep instead of `kept.every`); until then the cap bounds the worst case.

## D8. Budgets: a warning header, and 402 at the hard limit

**Decided:** each client (and optionally each project) has a monthly budget with a warning percentage. Past the warning the reply carries `x-poortwachter-budget-warning`; at the hard limit the gateway answers 402 `budget_exceeded`, with `x-should-retry: false`, before anything is sent to a provider.

**Alternatives:** 429 for budgets; a soft limit only; reserving cost before each call.

**Why:**
- 429 means "try again later", and SDKs retry it automatically, which would hammer the gateway. 402 says what happened, and the header stops SDK retries.
- The check runs before the call and the cost is booked after it, so concurrent calls can overshoot by at most (concurrent requests × their maximum output). Reserving the maximum up front would block legitimate calls near the limit. The overshoot is documented as a known limitation.

## D9. Prices come only from the config

**Decided:** Poortwachter ships no provider prices. Every route needs a price per million input and output tokens in the config (0 is allowed, for local models). Cost is stored as an integer in micro-units, so sums never drift.

**Alternatives:** ship a price list; fetch prices from the provider.

**Why:** prices change, and companies often have contract prices. A shipped list would be wrong silently, and the dashboard would show wrong numbers with confidence. The config makes the source explicit; the dashboard footer says amounts use "the prices in your configuration, not provider invoices".

## D10. Every request is audited, with redacted content only

**Decided:** every request gets an audit row: client, project, key id, model, route and attempts, status, latency, tokens, cost, the number of items removed per type, and the redacted messages and reply. Refusals inside the handler (budget, unknown model, input over `max_input_chars`) are audited too; requests refused before it (wrong key, rate limit, body over the size limit) appear only in the server log. `store_redacted_content: false` keeps metadata and counts only. Rows older than `retention_days` are deleted, with SQLite `secure_delete` on and a WAL checkpoint after each purge.

**Alternatives:** audit only successful calls; store full content encrypted; no content at all.

**Why:**
- An audit log that skips refusals cannot answer "who hit the budget, and when".
- Encrypted real content is still real content: a key leak exposes everything. Redacted content is useful for debugging ("what did the app send?") and shows the redaction working.
- What is in the database is exactly what the provider received. A detector miss therefore reaches both, and the eval reports those misses honestly rather than claiming zero.
- Without the checkpoint, deleted pages could survive in the WAL file after a purge.

## D11. Virtual keys are random and stored as SHA-256 hashes

**Decided:** keys are `pwk_` plus 32 random bytes (base64url). Only a SHA-256 hash is stored. The full key is shown once, when it is created.

**Alternatives:** bcrypt or argon2; storing keys encrypted.

**Why:** slow password hashes exist for low-entropy human passwords. A 256-bit random key cannot be brute-forced, so a fast hash is safe and keeps every request's key check cheap. Encryption would mean a decryption key on the same machine, which protects nothing.

## D12. Failover only when another provider could help

**Decided:** a model has an ordered list of routes. The gateway moves to the next route on connection errors, timeouts, 429, 5xx, other provider-side errors (such as a 401 for a wrong provider key) and a missing API key, but not when the provider rejects the request itself (400, 413, 422). A stream fails over only before its first event. A provider that failed is tried last for the next 30 seconds.

**Alternatives:** retry every error; no failover.

**Why:** a 400 from one provider ("bad request") will be a 400 from the next one too, and retrying it doubles the cost of a mistake. A wrong key or a missing model is specific to one provider, so another may still answer. Once a stream has started the app has already received text, and switching provider would splice two answers. The cooldown stops every request from waiting for the same timeout while a provider is down.

## D13. A cancelled call is billed at its estimate

**Decided:** when the app disconnects mid-request, the gateway aborts the provider call and records it as 499, billed at its estimated input tokens plus any output already received. The output estimate uses all the text that actually streamed, also when the reply was too long to store in the audit log.

**Alternatives:** bill nothing for cancelled calls.

**Why:** the provider may already have charged for the input. Billing nothing would let an app dodge its budget by disconnecting just before each reply finished.

## D14. All testing against a local model

**Decided:** every test, the eval and the demo use Ollama with `gemma4:e2b` on this machine, or recording fake providers. Real provider keys are only ever read from the environment, and none is needed to run anything in this repository.

**Alternatives:** test against hosted APIs.

**Why:** tests that need a paid key cannot run in CI or on a contributor's laptop, and tests full of planted personal data should never send it anywhere. A fake provider that records every byte is also the strongest test: it proves what left the gateway.

## D15. The dashboard: served by the gateway, vanilla code, strict CSP

**Decided:** a single page at `/dashboard/`, plain HTML, CSS and JavaScript with no build step. It is served from memory with `Content-Security-Policy: default-src 'none'; script-src 'self'; …`, and every value is written with `textContent`. It is protected by a separate admin token (at least 16 characters, compared in constant time, 10 wrong tries per minute per client address, IPv6 grouped by /64; behind a reverse proxy, `trust_proxy` lists the proxy so each client counts on its own), never by a virtual key.

**Alternatives:** a React app; no dashboard (only the API); reusing virtual keys for admin access.

**Why:**
- The dashboard shows redacted request content. A strict CSP with no inline script, and only `textContent`, means stored text can never become running script, even if an app sent HTML.
- A virtual key belongs to an app. Letting it open the dashboard would give every app every client's costs.
- Design: Dutch rail and airport wayfinding. Sign yellow is used only for navigation, and recent requests are a departure board where a failover reads as a platform change. It is recognisable to the intended users and keeps colour meaningful: state colours always come with a text label. See [DESIGN.md](DESIGN.md).

## D16. The eval measures the whole gateway, not the detector

**Decided:** `npm run eval` sends all 600 Waakhond test texts through a real gateway over HTTP, as JSON and as a stream, to a fake provider that records every byte. It then checks what arrived, per type. It also measures latency and scans the database files and the log.

**Alternatives:** report Waakhond's detector numbers only.

**Why:** the claim Poortwachter makes is "personal data does not reach the provider". That claim involves normalization, both API formats, streaming, restoration and storage, not only detection. The detector's own precision and recall stay in Waakhond's RESULTS.md, and this eval links to them.

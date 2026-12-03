# Poortwachter progress

Read this first when resuming. Tick items as they are done; the next unticked item is where to continue.

Notes for whoever resumes:
- The repo lives in an iCloud-synced folder. `node_modules` and the git database live in `*.nosync` folders.
  After every `npm install`, run `./scripts/hide-node-modules-from-icloud.sh`.
- The Waakhond detector is a git submodule at `vendor/waakhond` (pinned commit), installed as
  `@waakhond/detector` via `file:`. Clone with `git clone --recurse-submodules`, or run
  `git submodule update --init` after cloning.
- No build step: Node runs the TypeScript directly (`node --conditions=source src/cli.ts`).
- Local AI provider for all testing: Ollama with `gemma4:e2b`. Never use a Claude subscription login.
- TypeScript is pinned to 6.0.x (typescript-eslint does not support TS 7 yet), as in Waakhond.

## Step 0: tools
- [x] Plugins present: superpowers, context7, security-guidance, code-review, chrome-devtools-mcp, impeccable
- [x] Ollama installed (Homebrew), running as a service, model `gemma4:e2b` pulled

## Phase 1: core gateway
- [x] Project setup: package.json, TypeScript, ESLint, Vitest, MIT licence, .gitignore
- [x] Config: one YAML file, validated with zod, secrets only via environment variables
- [x] Redactor: pseudonymise every message with the Waakhond detector, count items per type
- [x] Stream restorer: placeholders split across chunks are restored correctly (property test)
- [x] OpenAI format: parse `/v1/chat/completions`, render JSON and SSE chunks
- [x] Anthropic format: parse `/v1/messages`, render JSON and SSE events
- [x] Providers: Ollama (native `/api/chat`), OpenAI, Anthropic, all streaming
- [x] Server: both endpoints, streaming, size limit, rate limit, safe errors
- [x] KEY TEST: recording mock provider proves planted personal data never reaches it (JSON + streaming, both formats)
- [x] Official OpenAI and Anthropic SDKs work against the gateway with one changed line
- [x] Ollama end to end (real model)
- [x] GitHub Actions CI, private repo `poortwachter`, CI green
- [x] Security review + code review of Phase 1, findings fixed (reviewed together with Phase 2)

## Phase 2: cost, budgets, audit, failover
- [x] SQLite storage (node:sqlite), migrations, retention purge
- [x] Virtual keys per client and project, stored hashed; CLI to create/list/revoke
- [x] Token counting (provider usage, estimate as fallback) and cost from the price config
- [x] Budgets per client (and optional per project): warning threshold + hard limit with clear error
- [x] Audit log: metadata + redacted content only
- [x] TEST: scan the whole database file (and server logs) for planted personal data
- [x] Failover between providers, tested with a mock provider that goes down
- [x] Security review + code review of Phase 2, findings fixed

## Phase 3: dashboard + measurements
- [x] Dashboard (Impeccable): cost per client/project, budget status, items removed per type, recent requests (redacted). `npm run demo` serves it on synthetic data, labelled "Demo data".
- [x] Dashboard tested in Chrome (DevTools MCP): 1440/768/375, no console errors, no overflow, Lighthouse accessibility 100, keyboard order, month select, sorting, row expansion. Impeccable finish review: one fix round (8 fixes); verdict "fix" with 7 of 8 resolved and 1 missing capture evidence, since captured (a failed row on the board), so all 8 are resolved.
- [x] eval: Waakhond test set end to end through the gateway (per-type removal): held-out 95.6% of items kept from the provider
- [x] eval: latency overhead vs Ollama (median, p95): +0.29 ms (instant provider), +1.6 ms on a 33 ms gemma4:e2b call
- [x] eval: storage check: 0 items in the log; database holds only what the provider also received (detector misses)
- [x] eval/RESULTS.md written (`npm run eval`)
- [x] Security review + code review of Phase 3, findings fixed (commit 86cff33; eval metric fixes with the results)

## Phase 4: polish
- [x] README: what, why (Dutch context), Mermaid architecture, quick start, SDK one-line switch, results, limitations, privacy statement
- [x] HTTPS / deployment notes, Dockerfile + docker-compose (CI builds the image and checks /healthz; Docker is not installed on this Mac)
- [x] DECISIONS.md, EXPLAINED.md, X-POSTS.md complete (X posts not posted)
- [x] Final security review + code review, findings fixed or documented (long broken streams billed from streamed text; one micro-unit budget rule for gateway and dashboard; trust_proxy and provider-key config checks; IPv6 client keys; dashboard sign-out and 429; docs corrected; CI on Node 24 and 26)
- [x] Everything committed and pushed; CI green (Node 24, Node 26, Docker)
- [x] Secrets scan of the repo (clean); asked, approved 2026-12-03: repo public, release v1.0.0

## Carry into the docs (limitations and decisions found along the way)
- Budget overspend is bounded only by concurrency x max output: the check runs before a request and usage is booked after it. (Security review #5; documented, not fixed.)
- Failed authentication (401) is not rate-limited; the per-key limiter needs a key. Put a reverse proxy with IP limits in front when exposed. (Security review #7, second half.)
- Waakhond's `detect()` has a quadratic overlap step (`resolveOverlaps`, `kept.every`) and the Pseudonymizer also slows down with many hits. Bounded here by `privacy.max_input_chars` (default 100,000); the real fix belongs upstream in Waakhond.
- Text is normalized (NFKC, Unicode spaces -> space, dashes -> "-", invisible characters removed) before checking, and the normalized text is what the provider gets. Restored values come back in normalized spelling.
- A call the app cancels is billed at its estimated input tokens (plus output received), because the provider may bill it. Attempts that failed over because of 5xx or timeouts are not billed.
- Replies longer than `max_input_chars` are left out of the audit log rather than cut, because a cut could split a value and hide it from the detector.
- The Impeccable finish reviewer and documenter agent types are not installed here; both ran as fresh general-purpose agents following Impeccable's own reference files (`reference/degraded/`).
- Live Ollama tests can time out (120 s) when the machine is busy; they pass when run alone.
- Phase 3 and the final reviews ran as independent general-purpose agents (read-only), because the security-review skill needs an `origin/HEAD` this repo does not set.
- The first real-model latency run was unfair (direct call sent the raw prompt, the gateway the shorter redacted one); the direct call now replays the gateway's exact request body.
- Phase 1 and Phase 2 were reviewed together, not separately. `rate-limit.ts` was written just before its test (TDD lapse).

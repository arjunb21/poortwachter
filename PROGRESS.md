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
- [ ] GitHub Actions CI, private repo `poortwachter`, CI green
- [ ] Security review + code review of Phase 1, findings fixed

## Phase 2: cost, budgets, audit, failover
- [x] SQLite storage (node:sqlite), migrations, retention purge
- [x] Virtual keys per client and project, stored hashed; CLI to create/list/revoke
- [x] Token counting (provider usage, estimate as fallback) and cost from the price config
- [x] Budgets per client (and optional per project): warning threshold + hard limit with clear error
- [x] Audit log: metadata + redacted content only
- [x] TEST: scan the whole database file (and server logs) for planted personal data
- [x] Failover between providers, tested with a mock provider that goes down
- [ ] Security review + code review of Phase 2, findings fixed

## Phase 3: dashboard + measurements
- [ ] Dashboard (Impeccable): cost per client/project, budget status, items removed per type, recent requests (redacted)
- [ ] Dashboard tested in Chrome (DevTools MCP)
- [ ] eval: Waakhond test set end to end through the gateway (per-type removal)
- [ ] eval: latency overhead vs Ollama (median, p95)
- [ ] eval: storage check (zero raw personal data in logs/database)
- [ ] eval/RESULTS.md written
- [ ] Security review + code review of Phase 3, findings fixed

## Phase 4: polish
- [ ] README: what, why (Dutch context), Mermaid architecture, quick start, SDK one-line switch, results, limitations, privacy statement
- [ ] HTTPS / deployment notes, Dockerfile + docker-compose
- [ ] DECISIONS.md, EXPLAINED.md, X-POSTS.md complete
- [ ] Final security review + code review, findings fixed or documented
- [ ] Everything committed and pushed; CI green
- [ ] Secrets scan of the repo; ASK before making public + release v1.0.0

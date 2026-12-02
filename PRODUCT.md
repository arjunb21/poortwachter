# Product

<!-- impeccable:product-schema 1 -->

Written from the project brief, without an interview: the owner asked for autonomous work. Lines marked *(assumption)* are inferences from the brief, not confirmed facts.

## Platform

web

## Stack

Static HTML, CSS and JavaScript served by the gateway itself (Fastify). No build step, no framework, no external requests, strict Content Security Policy. The data comes from two small JSON endpoints on the same server.

## Users

- **The person who runs the gateway** at a Dutch company or agency: an engineer, IT lead or privacy officer who set up Poortwachter so colleagues and client projects can use AI models without sending personal data out. They open the dashboard to see what AI use costs per client and project, whether a budget is about to run out, and whether the redaction is doing its work. *(assumption: checked a few times a week, and when a budget warning arrives)*
- **A reviewer of this portfolio project**: a hiring engineer at a Dutch AI company, looking at a screenshot in the README or running the quick start. They need to understand within seconds what the gateway does and that it works.

## Product Purpose

Poortwachter is an open-source AI gateway. Apps call it instead of OpenAI, Anthropic or a local Ollama model. Before a request leaves, it replaces Dutch personal data (names, BSN, IBAN, e-mail, phone, postcode and address, date of birth) with placeholders such as `[PERSOON_1]`, then puts the real values back in the answer, also when streaming. It tracks tokens and cost per client and project, enforces monthly budgets, keeps an audit log with redacted content only, and fails over to the next provider.

The dashboard makes that visible: cost per client and project this month, budget status, personal-data items removed per type, and the most recent requests as they were stored (redacted).

## Positioning

Built specifically for Dutch personal data, reusing the Waakhond detector (checksummed BSN and IBAN, Dutch names with tussenvoegsels, Dutch addresses and postcodes). The audit log provably holds no raw personal data: a test scans the database file and logs for planted values. Runs entirely on the company's own machine.

## Operating Context

- Runs locally or on a company server, usually bound to 127.0.0.1. The dashboard is behind an admin token from an environment variable.
- Data sources: the SQLite database (monthly usage per client/project/provider/model, monthly counts of removed items per type, the audit log of recent requests) and the YAML config (clients, projects, budgets, currency).
- Money is in the configured currency (EUR by default). Prices are the company's own configured rates, not real provider prices.
- Budgets reset monthly (UTC). A warning threshold (percentage) and a hard limit per client, optionally per project.

## Capabilities and Constraints

- Read-only: the dashboard shows data; keys, budgets and config are changed via the CLI and YAML file.
- Must never show raw personal data. It only ever receives what the database stores, which is redacted.
- Strict CSP: no inline scripts or styles, no third-party fonts or scripts, everything self-hosted.
- Terminology: client (klant), project, budget, placeholder, "items removed" (personal-data items replaced by a placeholder), provider, route, failover.
- Interface language: English *(assumption: the portfolio audience is international; the personal-data types keep their Dutch labels such as PERSOON and BSN, because those are the placeholders the system really uses)*.

## Evidence on Hand

- Real behaviour of the running gateway: demo data can be produced by sending synthetic requests through it to the local Ollama model (`gemma4:e2b`).
- Synthetic test data only: names like "Sanne de Vries" and checksum-valid but invented BSNs and IBANs (`test/helpers/fixtures.ts`). No real customers, no testimonials, no real provider prices. Any demo figures shown are labelled as synthetic.

## Product Principles

1. **Proof over promise.** Show what was removed and what was stored, so the privacy claim can be checked, not just believed.
2. **Money questions first.** Who spent what this month, and who is close to their limit.
3. **Nothing personal, ever.** The dashboard shows only redacted content and counts.
4. **Quiet and exact.** An operations tool: dense, scannable, precise numbers, no decoration.

## Accessibility & Inclusion

WCAG 2.2 AA: contrast, keyboard access, visible focus, no information carried by colour alone (budget states also carry text), reduced motion respected.

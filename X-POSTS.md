# Draft X posts

One draft per milestone, each at most 280 characters. Not posted. Check the numbers against [eval/RESULTS.md](eval/RESULTS.md) and add the repository link once it is public.

## Phase 1: the core gateway

> Building Poortwachter: an open-source AI gateway for Dutch organisations. Apps point their OpenAI or Anthropic SDK at it; it swaps names, BSNs and IBANs for placeholders and puts them back in the answer, even mid-stream. A fake provider records every byte to prove nothing leaks.

## Phase 2: keys, cost, budgets, audit, failover

> Poortwachter now knows who is calling and what it costs. Virtual keys per client and project, stored as hashes. Budgets with a warning header and a hard 402 stop. An audit log with redacted text only. And failover to the next provider when one goes down.

## Phase 3: dashboard and eval

> Poortwachter has a dashboard, styled like a Dutch station departure board: a failover shows as a platform change. Tested end to end on 600 Dutch texts: 95.6% of personal data kept from the provider on held-out texts, misses listed, 0.3 ms added per request.

## Phase 4: release

> Poortwachter is done: an AI gateway that keeps Dutch personal data away from AI providers and tracks cost, budgets and an audit log per client. One-line SDK switch, one YAML file, SQLite, MIT. The README lists what it still misses, mostly uncommon names.

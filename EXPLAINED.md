# Poortwachter, explained

This is the plain-language tour of how Poortwachter works, part by part. No prior knowledge needed.

## The idea in one paragraph

A company's apps send text to AI providers such as OpenAI or Anthropic: a support bot, an HR assistant, a tool that drafts e-mails. That text often contains a customer's name, their BSN or their bank number, and once it is sent, it is on someone else's servers. Poortwachter ("gatekeeper") is a server that sits in between. Apps send their AI requests to Poortwachter instead of to the provider. Poortwachter swaps every piece of Dutch personal data for a label such as `[PERSOON_1]`, sends that to the provider, and puts the real values back into the answer before the app sees it. On the way it counts what every call costs, stops a client that goes over its budget, and keeps a log of what happened (with the labels, never the real values).

## The path of one request

```text
app ──► Poortwachter ──► provider (OpenAI, Anthropic, or a local model)
          1. who is calling?        (virtual key → client and project)
          2. is the request allowed? (size, rate limit, budget)
          3. clean the text          (normalize, find personal data, replace with labels)
          4. send it                 (first provider; the next one if it is down)
          5. restore the answer      (labels → real values, also while streaming)
          6. write it down           (cost, counts, the cleaned text)
```

The rest of this file walks through those six steps.

---

## 1. Who is calling: virtual keys

Every app gets its own key from Poortwachter, such as `pwk_…`. The key belongs to one client and one project ("Acme, support bot"). The real OpenAI or Anthropic key stays on the Poortwachter server, read from an environment variable, and no app ever sees it.

Poortwachter stores only a fingerprint of each key (a SHA-256 hash), not the key itself. When a request comes in, it computes the fingerprint and looks it up. If someone copies the database, the keys are useless to them. A leaked app key can be revoked on its own, without touching the provider key.

## 2. Is the request allowed?

Three checks run before any text is looked at:

- **Size.** Bodies over 512 KB and texts over 100,000 characters are refused. This keeps one huge request from tying up the server.
- **Rate.** Each key may send 60 requests per minute (configurable).
- **Budget.** Each client has a monthly budget in euros, and optionally each project too. Past the warning level (say 80%) the answer carries a warning header. At 100%, Poortwachter answers "402 budget exceeded" and sends nothing to the provider.

## 3. Cleaning the text

This is the heart of the project.

**First, normalize.** The same number can be written in ways that look identical to a person but not to a computer: full-width digits (１２３), a non-breaking space, an invisible "zero-width" character between two digits, a special dash. Poortwachter first turns all of these into their plain form. Then it checks the plain text, and that plain text is also what gets sent. Checking one version and sending another would open a gap that the security review found and closed.

**Then, find personal data.** Poortwachter uses the detector from [Waakhond](https://github.com/arjunb21/waakhond), an earlier project of mine:

- BSN and IBAN have a built-in check digit (the *elfproef* and mod-97), so a random number is almost never mistaken for one.
- Phone numbers, postcodes, e-mail addresses, street addresses and dates of birth have fixed patterns.
- Names are found with Dutch name lists and context clues ("Beste …", "mevrouw …").

**Then, replace.** Each item becomes a label, numbered within the request:

> Beste Sanne de Vries, je BSN 111222333 staat in het dossier.

becomes

> Beste [PERSOON_1], je BSN [BSN_1] staat in het dossier.

The list "PERSOON_1 = Sanne de Vries" lives only in memory for this one request. It is never written anywhere, and it is gone when the request is done.

## 4. Sending it, with failover

A company configures model names, such as `assistant`, and the order of providers behind each one: "try OpenAI, and if it is down, use the local model". If the first provider cannot be reached, times out, or answers with a server error, Poortwachter tries the next. If a provider says the request itself is wrong (a 400), it does not try the others: they would say the same.

On the dashboard this looks like a train changing platform: the planned provider is struck through, with an arrow to the one that answered.

## 5. Restoring the answer, also while it streams

The provider answers with the labels: "Beste [PERSOON_1], …". Poortwachter puts the real values back, so the app receives "Beste Sanne de Vries, …".

Most apps ask for a **streaming** answer: the text arrives in small pieces, word by word. That creates a puzzle. A label can be cut in half between two pieces:

```text
piece 1: "Beste [PERS"
piece 2: "OON_1], dank je"
```

If Poortwachter passed piece 1 straight on, the app would show "[PERS" and the name would never appear. So Poortwachter holds back only the end of the text that *could still become* a label, waits for the next piece, and lets it through once it is sure. Everything else flows on immediately. A test splits answers at thousands of random places to check that the result is always exactly the same as restoring the whole answer at once.

## 6. Writing it down: cost and the audit log

For every chat request from a known key, also one it refuses for its budget, Poortwachter writes one row to a local SQLite database:

- who called (client, project, key id) and when;
- which provider answered, and which ones failed first;
- the number of tokens and the cost, using the prices in the configuration;
- how many items of each type were removed;
- the cleaned text and the cleaned answer, with labels, never the real values. This can be switched off.

Rows older than the retention period (30 days by default) are deleted. The monthly totals for cost and counts are kept.

The **prices** come only from the configuration file. Poortwachter does not ship price lists, because prices change and companies often pay contract prices.

## The dashboard

At `/dashboard/`, protected by a separate admin token, the gateway shows:

- **Budgets:** every client and project, how much of the budget is used, warning and over-budget states.
- **Personal data removed:** how many names, BSNs, IBANs and so on were replaced this month.
- **Cost by project:** a table, plus the last six months.
- **Recent requests:** a departure board. Open a row to see exactly what was sent and what came back, with labels.

`npm run demo` starts a gateway with six months of invented data, so the dashboard can be tried without any setup.

## How I know it works

- **The key test.** A fake provider records every byte it receives. Tests send texts full of planted personal data through the gateway, in both API formats, as JSON and as streams, and then search the recording. Nothing planted may appear. Other tests search the database file and the server log the same way.
- **The eval** (`npm run eval`) sends all 600 texts of Waakhond's test set through the gateway and reports, per type, how many items were kept from the provider. It also measures how much time the gateway adds. See [eval/RESULTS.md](eval/RESULTS.md).
- **What it cannot promise.** The detector is rules, not magic: a name it does not recognise goes to the provider as written. The eval counts these misses and shows them, rather than claiming zero.

## The parts of the project

```text
src/server.ts, pipeline.ts      the two endpoints and the six steps above
src/privacy/                    normalize, replace, restore (also while streaming)
src/providers/                  Ollama, OpenAI and Anthropic clients
src/router.ts                   provider order and failover
src/storage/store.ts            keys, cost, budgets, audit log (SQLite)
src/dashboard/                  the admin page and its API
vendor/waakhond/                the detector (git submodule)
test/                           unit tests and the key tests with fake providers
eval/                           the end-to-end measurement and RESULTS.md
```

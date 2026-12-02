// Poortwachter dashboard. Plain browser JavaScript, no build step.
// Every value from the API is written with textContent, never as HTML.

const TOKEN_KEY = "poortwachter.adminToken";
const REFRESH_MS = 30_000;
/** Rows the board shows before "Show earlier requests". */
const BOARD_ROWS = 20;

const PII_DESCRIPTIONS = {
  PERSOON: "Names",
  BSN: "Citizen service numbers",
  IBAN: "Bank account numbers",
  EMAIL: "E-mail addresses",
  TELEFOON: "Phone numbers",
  ADRES: "Street addresses",
  POSTCODE: "Postcodes",
  GEBOORTEDATUM: "Dates of birth",
};

const STATUS_TEXT = { ok: "Within budget", warning: "Warning", exceeded: "Over budget" };

const $ = (id) => document.getElementById(id);

const state = {
  token: sessionStorage.getItem(TOKEN_KEY) ?? "",
  /** The month picked in the select, or "" to follow the current month (also across the 1st). */
  pick: "",
  month: "",
  currentMonth: "",
  overview: null,
  requests: [],
  seen: new Set(),
  /** Rows marked "New" that nobody has pointed at or focused yet. */
  unnoticed: new Set(),
  firstLoad: true,
  open: new Set(),
  showAll: false,
  sort: { key: "client", dir: "ascending" },
  timer: 0,
  /** Each load gets a number; only the newest one's answer is shown. */
  loadSeq: 0,
  inFlight: 0,
};

// ---------- helpers ----------

function el(tag, options = {}, children = []) {
  const node = document.createElement(tag);
  if (options.className) node.className = options.className;
  if (options.text !== undefined) node.textContent = String(options.text);
  if (options.attrs) for (const [k, v] of Object.entries(options.attrs)) node.setAttribute(k, v);
  for (const child of children) if (child) node.append(child);
  return node;
}

function icon(name, className = "icon") {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", className);
  svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  use.setAttribute("href", `#i-${name}`);
  svg.append(use);
  return svg;
}

let money = new Intl.NumberFormat("en-IE", { style: "currency", currency: "EUR" });
let moneyFine = new Intl.NumberFormat("en-IE", { style: "currency", currency: "EUR", minimumFractionDigits: 4, maximumFractionDigits: 4 });
const count = new Intl.NumberFormat("en-IE");

function setCurrency(currency) {
  try {
    money = new Intl.NumberFormat("en-IE", { style: "currency", currency });
    moneyFine = new Intl.NumberFormat("en-IE", { style: "currency", currency, minimumFractionDigits: 4, maximumFractionDigits: 4 });
    moneyWhole = new Intl.NumberFormat("en-IE", { style: "currency", currency, maximumFractionDigits: 0 });
  } catch {
    // Unknown currency code: keep the previous formatter.
  }
}

const formatMoney = (n) => (n > 0 && n < 0.01 ? moneyFine.format(n) : money.format(n));
/** On the board, cents only, so the column stays aligned; the exact amount is in the row's details. */
const formatMoneyShort = (n) => (n > 0 && n < 0.01 ? `< ${money.format(0.01)}` : money.format(n));
let moneyWhole = new Intl.NumberFormat("en-IE", { style: "currency", currency: "EUR", maximumFractionDigits: 0 });

function monthName(month, style = "long") {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-GB", { month: style, year: style === "long" ? "numeric" : undefined, timeZone: "UTC" });
}

const pct = (part, whole) => (whole > 0 ? Math.min(100, (part / whole) * 100) : 0);

// ---------- API ----------

class AuthError extends Error {}
/** Too many wrong tokens from this address. Temporary: the token in this tab may well be right. */
class RateLimitError extends Error {}

async function api(path) {
  const res = await fetch(path, { headers: { authorization: `Bearer ${state.token}` }, cache: "no-store" });
  if (res.status === 401) throw new AuthError("The admin token was not accepted.");
  if (res.status === 429) throw new RateLimitError("Too many wrong admin tokens came from this address.");
  if (!res.ok) throw new Error(`The gateway answered ${res.status}.`);
  return res.json();
}

async function load() {
  // A newer load (the timer, Refresh, a month picked meanwhile) always wins: older answers are dropped.
  const seq = ++state.loadSeq;
  state.inFlight++;
  const refresh = $("refresh");
  refresh.setAttribute("aria-busy", "true");
  refresh.disabled = true;
  try {
    const query = state.pick ? `?month=${encodeURIComponent(state.pick)}` : "";
    const [overview, requests] = await Promise.all([api(`/dashboard/api/overview${query}`), api("/dashboard/api/requests?limit=50")]);
    if (seq !== state.loadSeq) return;
    state.overview = overview;
    state.currentMonth = overview.currentMonth;
    state.month = overview.month;
    state.requests = requests.requests;
    setCurrency(overview.currency);
    $("demo-mark").hidden = overview.demo !== true;
    hideBanner();
    render();
    $("updated").textContent = `Updated ${new Date(overview.generatedAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
  } catch (err) {
    if (seq !== state.loadSeq) return;
    // A wrong token signs out. Too many wrong tokens from this address (429) is temporary: keep a token
    // that already worked, but a token that never loaded anything is treated as a failed sign-in.
    if (err instanceof AuthError || (err instanceof RateLimitError && !state.overview)) {
      signOut(err instanceof RateLimitError ? `${err.message} Wait a minute, then try again.` : err.message);
      return;
    }
    showBanner(`Could not load the dashboard: ${err.message} It tries again every 30 seconds.`);
  } finally {
    state.inFlight--;
    if (state.inFlight === 0) {
      refresh.removeAttribute("aria-busy");
      refresh.disabled = false;
    }
  }
}

function schedule() {
  clearInterval(state.timer);
  state.timer = setInterval(() => {
    if (document.visibilityState === "visible") load();
  }, REFRESH_MS);
}

// ---------- rendering ----------

function render() {
  renderMonths();
  renderBudgets();
  renderPii();
  renderCost();
  renderBoard();
}

function renderMonths() {
  const select = $("month");
  const months = state.overview.months;
  select.replaceChildren(...months.map((m) => el("option", { text: monthName(m), attrs: { value: m } })));
  select.value = state.month;
  select.disabled = false;
}

function meter(spent, scale, { warnAt, limit } = {}) {
  const bar = el("div", { className: "meter", attrs: { "aria-hidden": "true" } });
  const fill = el("span", { className: "meter-fill" });
  fill.style.width = `${pct(spent, scale)}%`;
  bar.append(fill);
  if (warnAt !== undefined) {
    const mark = el("span", { className: "meter-mark" });
    mark.style.left = `calc(${pct(warnAt, scale)}% - 1px)`;
    bar.append(mark);
  }
  if (limit !== undefined && limit < scale) {
    // Spending past the limit gets its own segment, so the overrun reads as a length.
    if (spent > limit) {
      const over = el("span", { className: "meter-over" });
      over.style.left = `${pct(limit, scale)}%`;
      over.style.width = `${pct(spent, scale) - pct(limit, scale)}%`;
      bar.append(over);
    }
    const mark = el("span", { className: "meter-limit" });
    mark.style.left = `calc(${pct(limit, scale)}% - 1.5px)`;
    bar.append(mark);
  }
  return bar;
}

function statusLabel(status, percent) {
  if (!status) return el("span", { className: "status status-none", text: "No own budget" });
  const text = status === "ok" ? STATUS_TEXT.ok : `${STATUS_TEXT[status]} · ${percent}%`;
  return el("span", { className: `status status-${status}`, text });
}

function renderBudgets() {
  const { clients } = state.overview;
  const list = $("budget-list");
  list.removeAttribute("aria-busy");
  const warn = clients.filter((c) => c.status === "warning").length;
  const over = clients.filter((c) => c.status === "exceeded").length;
  $("budgets-note").textContent =
    over + warn === 0
      ? `${monthName(state.month)}. Every client is within budget. Budgets reset on the 1st (UTC).`
      : `${monthName(state.month)}. ${over ? `${over} over budget` : ""}${over && warn ? ", " : ""}${warn ? `${warn} in warning` : ""}. Budgets reset on the 1st (UTC).`;

  list.replaceChildren(
    ...clients.map((c) => {
      // One fixed scale per client: its budget, or what it spent if that is more. Project rows use the same scale.
      const scale = Math.max(c.budgetEur, c.spentEur);
      const row = el("div", { className: "client-row" }, [
        el("span", { className: "client-name", text: c.name }),
        el("span", { className: "amount" }, [el("strong", { text: formatMoney(c.spentEur) }), el("span", { className: "of", text: ` of ${formatMoney(c.budgetEur)}` })]),
        meter(c.spentEur, scale, { warnAt: (c.budgetEur * c.warnAtPercent) / 100, limit: c.budgetEur }),
        statusLabel(c.status, c.percentUsed),
      ]);
      row.setAttribute("aria-label", `${c.name}: ${formatMoney(c.spentEur)} of ${formatMoney(c.budgetEur)}, ${STATUS_TEXT[c.status].toLowerCase()}`);
      const projects = c.projects.map((p) =>
        el("div", { className: `project-row${p.status ? ` is-${p.status}` : ""}` }, [
          el("span", { className: "project-name", text: p.name }),
          el("span", { className: "amount" }, [
            el("strong", { text: formatMoney(p.spentEur) }),
            p.budgetEur !== null ? el("span", { className: "of", text: ` of ${formatMoney(p.budgetEur)}` }) : null,
          ]),
          meter(p.spentEur, scale, p.budgetEur !== null ? { limit: p.budgetEur } : {}),
          statusLabel(p.status, p.percentUsed ?? 0),
        ]),
      );
      return el("div", { className: `client is-${c.status}` }, [row, ...projects]);
    }),
  );
}

function renderPii() {
  const { pii, placeholderLabels, totals } = state.overview;
  const list = $("pii-list");
  list.removeAttribute("aria-busy");
  const max = Math.max(1, ...Object.values(pii));
  $("privacy-note").textContent =
    totals.piiItems === 0
      ? `${monthName(state.month)}. Nothing removed yet: items appear here as soon as a request with personal data passes through.`
      : `${monthName(state.month)}. ${count.format(totals.piiItems)} items removed before requests left the gateway.`;
  list.replaceChildren(
    ...Object.entries(pii).map(([type, n]) => {
      const bar = el("span");
      bar.style.width = `${pct(n, max)}%`;
      return el("li", { className: `pii-item${n === 0 ? " is-zero" : ""}` }, [
        el("span", { className: "pii-label" }, [el("span", { className: "pii-tag", text: `[${placeholderLabels[type] ?? type}]` }), el("span", { className: "pii-desc", text: PII_DESCRIPTIONS[type] ?? type })]),
        el("span", { className: "pii-bar", attrs: { "aria-hidden": "true" } }, [bar]),
        el("span", { className: "pii-count", text: count.format(n) }),
      ]);
    }),
  );
  let total = list.parentElement.querySelector(".pii-total");
  if (!total) {
    total = el("p", { className: "pii-total" });
    list.after(total);
  }
  total.replaceChildren(el("span", { text: "Total this month" }), el("span", { text: count.format(totals.piiItems) }));
}

function renderHistory() {
  const { history } = state.overview;
  const max = Math.max(0.000001, ...history.map((h) => h.costEur));
  $("history").replaceChildren(
    ...history.map((h) => {
      const bar = el("span", { className: "history-bar" });
      bar.style.height = `${Math.max(2, pct(h.costEur, max))}%`;
      const current = h.month === state.month;
      return el("li", { className: current ? "is-current" : "", attrs: { "aria-label": `${monthName(h.month)}: ${formatMoney(h.costEur)}` } }, [
        el("span", { className: "history-value", text: moneyWhole.format(h.costEur), attrs: { "aria-hidden": "true" } }),
        bar,
        el("span", { className: "history-month", text: monthName(h.month, "short"), attrs: { "aria-hidden": "true" } }),
      ]);
    }),
  );
}

function clientName(id) {
  return state.overview.clients.find((c) => c.id === id)?.name ?? id;
}

function projectName(clientId, projectId) {
  return state.overview.clients.find((c) => c.id === clientId)?.projects.find((p) => p.id === projectId)?.name ?? projectId;
}

function renderCost() {
  const { usage, totals } = state.overview;
  renderHistory();
  $("cost-note").textContent = `${formatMoney(totals.costEur)} in ${monthName(state.month)}, ${count.format(totals.requests)} requests${totals.errors ? `, ${count.format(totals.errors)} failed` : ""}.`;

  const rows = usage.map((u) => ({ ...u, client: clientName(u.clientId), project: projectName(u.clientId, u.projectId) }));
  const { key, dir } = state.sort;
  const sign = dir === "ascending" ? 1 : -1;
  rows.sort((a, b) => (typeof a[key] === "number" ? (a[key] - b[key]) * sign : String(a[key]).localeCompare(String(b[key])) * sign) || a.project.localeCompare(b.project));

  for (const th of document.querySelectorAll("#cost-table th")) {
    if (th.dataset.key === key) th.setAttribute("aria-sort", dir);
    else th.removeAttribute("aria-sort");
  }

  const body = $("cost-body");
  if (rows.length === 0) {
    body.replaceChildren(
      el("tr", {}, [
        el("td", { attrs: { colspan: "7" } }, [
          el("p", { className: "empty" }, [
            el("strong", { text: `No requests in ${monthName(state.month)}. ` }),
            "Cost appears here per client and project as soon as an app sends a request with its virtual key.",
          ]),
        ]),
      ]),
    );
    $("cost-foot").replaceChildren();
    return;
  }
  body.replaceChildren(
    ...rows.map((r) =>
      el("tr", {}, [
        el("td", { className: "client-cell", text: r.client }),
        el("td", { text: r.project }),
        el("td", { className: "num col-requests", text: count.format(r.requests) }),
        el("td", { className: `num col-errors ${r.errors ? "has-errors" : "muted"}`, text: count.format(r.errors) }),
        el("td", { className: "num col-tokens", text: count.format(r.inputTokens) }),
        el("td", { className: "num col-tokens", text: count.format(r.outputTokens) }),
        el("td", { className: "num cost-cell", text: formatMoney(r.costEur) }),
      ]),
    ),
  );
  const sum = (k) => rows.reduce((n, r) => n + r[k], 0);
  $("cost-foot").replaceChildren(
    el("tr", {}, [
      el("td", { text: "Total" }),
      el("td", { text: "" }),
      el("td", { className: "num col-requests", text: count.format(sum("requests")) }),
      el("td", { className: "num col-errors", text: count.format(sum("errors")) }),
      el("td", { className: "num col-tokens", text: count.format(sum("inputTokens")) }),
      el("td", { className: "num col-tokens", text: count.format(sum("outputTokens")) }),
      el("td", { className: "num", text: formatMoney(sum("costEur")) }),
    ]),
  );
}

function requestStatus(r) {
  if (r.httpStatus < 400) return { cls: "ok", text: "Delivered" };
  switch (r.errorCode) {
    case "budget_exceeded":
      return { cls: "exceeded", text: "Over budget" };
    case "client_closed":
      return { cls: "none", text: "Cancelled by app" };
    case "rate_limited":
      return { cls: "warning", text: "Rate limited" };
    case "request_too_large":
      return { cls: "warning", text: "Too large" };
    case "model_not_found":
      return { cls: "warning", text: "Unknown model" };
    case "invalid_request":
    case "unsupported_feature":
      return { cls: "warning", text: "Rejected" };
    default:
      return { cls: "exceeded", text: "Failed" };
  }
}

/** A request that reached a provider other than the first one planned: a platform change. */
function isPlatformChange(r) {
  return Boolean(r.provider) && r.attempts.some((a) => a.error && a.error !== "cancelled by the app");
}

function via(r) {
  const used = r.provider ? { provider: r.provider, model: r.providerModel } : null;
  const failed = r.attempts.filter((a) => a.error && !(used && a.provider === used.provider && a.error === "cancelled by the app"));
  const wrap = el("div");
  const line = el("span", { className: "via" });
  // Planned routes that did not answer are struck through; arrows only between stops.
  const stops = failed.map((f) => el("span", { className: "platform platform-old", text: f.provider, attrs: { title: `${f.provider} did not answer: ${f.error}` } }));
  if (used) stops.push(el("span", { className: "platform", text: used.provider }));
  stops.forEach((stop, i) => {
    if (i > 0) line.append(icon("arrow"));
    line.append(stop);
  });
  if (stops.length === 0) line.append(el("span", { className: "dim", text: "Not sent" }));
  if (used) line.append(el("span", { className: "via-model", text: used.model ?? "" }));
  wrap.append(line);
  return wrap;
}

function removed(r) {
  const labels = state.overview.placeholderLabels;
  const entries = Object.entries(r.piiCounts).filter(([, n]) => n > 0);
  if (entries.length === 0) return el("span", { className: "dim", text: "None" });
  return el(
    "span",
    { className: "removed" },
    entries.map(([type, n]) => el("span", { text: `${labels[type] ?? type} ${n}` })),
  );
}

/** Text with placeholders like [PERSOON_1] marked, built from text nodes only. */
function withPlaceholders(text) {
  const out = el("p", { className: "message-text" });
  const pattern = /\[[A-Z]+(?:_[A-Z]+)*_\d+\]/g;
  let last = 0;
  for (const m of text.matchAll(pattern)) {
    out.append(document.createTextNode(text.slice(last, m.index)));
    out.append(el("span", { className: "ph", text: m[0] }));
    last = m.index + m[0].length;
  }
  out.append(document.createTextNode(text.slice(last)));
  return out;
}

function detail(r) {
  const sent = el("div", {}, [el("h3", { text: "Sent to the provider" })]);
  if (r.redactedMessages) {
    for (const m of r.redactedMessages) sent.append(el("div", { className: "message" }, [el("span", { className: "message-role", text: m.role }), withPlaceholders(m.content)]));
  } else {
    sent.append(el("p", { className: "message-text dim", text: "Not stored (store_redacted_content is off, or the request was refused before it was read)." }));
  }
  sent.append(el("h3", { text: "Reply as stored" }));
  sent.append(r.redactedResponse ? withPlaceholders(r.redactedResponse) : el("p", { className: "message-text dim", text: "No reply stored." }));

  const facts = el("dl", { className: "facts" });
  const fact = (k, v) => facts.append(el("dt", { text: k }), el("dd", { text: v }));
  fact("Request id", r.id);
  fact("Endpoint", r.endpoint === "anthropic" ? "/v1/messages" : "/v1/chat/completions");
  fact("Model asked", r.modelRequested);
  fact("Streaming", r.stream ? "Yes" : "No");
  fact("HTTP status", `${r.httpStatus}${r.errorCode ? ` (${r.errorCode})` : ""}`);
  fact("Latency", `${count.format(r.latencyMs)} ms`);
  fact("Tokens", `${count.format(r.inputTokens)} in, ${count.format(r.outputTokens)} out${r.usageEstimated ? " (estimated)" : ""}`);
  fact("Cost", formatMoney(r.costEur));
  const attempts = el(
    "ol",
    { className: "attempts" },
    r.attempts.map((a) => el("li", { className: a.error ? "failed" : "", text: `${a.provider} (${a.model}): ${a.error ?? "answered"}` })),
  );
  const meta = el("div", {}, [el("h3", { text: "Details" }), facts]);
  if (r.attempts.length) meta.append(el("h3", { text: "Route" }), attempts);
  return el("div", { className: "detail" }, [sent, meta]);
}

function renderBoard() {
  const body = $("board-body");
  body.removeAttribute("aria-busy");
  const more = state.requests.length - BOARD_ROWS;
  $("board-more-wrap").hidden = more <= 0;
  $("board-more").textContent = state.showAll ? "Show fewer requests" : `Show earlier requests (${more} more)`;
  $("board-more").setAttribute("aria-expanded", String(state.showAll));
  if (state.requests.length === 0) {
    body.replaceChildren(
      el("tr", {}, [
        el("td", { attrs: { colspan: "8" } }, [
          el("p", { className: "empty" }, [
            el("strong", { text: "No requests yet. " }),
            "Create a key with ",
            el("code", { text: "npm run keys -- create --client <id> --project <id>" }),
            ", point an app at this gateway's /v1 address with that key, and send a message. It shows up here, with its personal data already replaced.",
          ]),
        ]),
      ]),
    );
    return;
  }
  const today = new Date().toDateString();
  // Mark every row that arrived since the last look, also those behind "Show earlier requests".
  if (!state.firstLoad) for (const r of state.requests) if (!state.seen.has(r.id)) state.unnoticed.add(r.id);
  const rows = [];
  for (const r of state.showAll ? state.requests : state.requests.slice(0, BOARD_ROWS)) {
    const when = new Date(r.ts);
    const isNew = state.unnoticed.has(r.id);
    const open = state.open.has(r.id);
    const detailId = `detail-${r.id}`;
    const toggle = el("button", { className: "row-toggle", attrs: { type: "button", "aria-expanded": String(open), "aria-controls": detailId } }, [
      icon("chevron"),
      el("span", { text: when.toLocaleTimeString("en-GB") }),
    ]);
    toggle.setAttribute("aria-label", `${when.toLocaleTimeString("en-GB")}, ${clientName(r.clientId)}: show what was sent and stored`);
    const status = requestStatus(r);
    // A platform change (failover) or a failed departure keeps its mark for as long as it is on the board.
    const changed = isPlatformChange(r);
    const failed = status.text === "Failed";
    const flag = changed ? "Platform change" : failed ? "Not delivered" : "";
    const tr = el("tr", { className: `board-row${isNew ? " is-new" : ""}${open ? " is-open" : ""}${changed ? " is-changed" : ""}${failed ? " is-failed" : ""}` }, [
      el("td", { className: "cell-time" }, [
        toggle,
        when.toDateString() !== today ? el("span", { className: "row-date", text: when.toLocaleDateString("en-GB", { day: "numeric", month: "short" }) }) : null,
        flag ? el("span", { className: "row-flag", text: flag }) : null,
      ]),
      el("td", { className: "cell-who" }, [el("span", { className: "who" }, [el("span", { className: "who-client", text: clientName(r.clientId) }), el("span", { className: "who-project", text: projectName(r.clientId, r.projectId) })])]),
      el("td", { className: "col-model", text: r.modelRequested }),
      el("td", { className: "cell-via" }, [via(r)]),
      el("td", { className: "cell-removed" }, [removed(r)]),
      el("td", { className: "num col-tokens", text: count.format(r.inputTokens + r.outputTokens) }),
      el("td", { className: "num cell-cost", text: formatMoneyShort(r.costEur) }),
      el("td", { className: "cell-status" }, [el("span", { className: `status status-${status.cls}`, text: status.text }), el("span", { className: "row-new", text: "New" })]),
    ]);
    // A new row stays lit until someone has looked at it.
    const notice = () => {
      tr.classList.remove("is-new");
      state.unnoticed.delete(r.id);
    };
    tr.addEventListener("pointerenter", notice, { once: true });
    tr.addEventListener("focusin", notice, { once: true });
    const detailRow = el("tr", { className: "detail-row", attrs: { id: detailId } }, [el("td", { attrs: { colspan: "8" } }, [detail(r)])]);
    detailRow.hidden = !open;
    toggle.addEventListener("click", () => {
      const nowOpen = toggle.getAttribute("aria-expanded") !== "true";
      toggle.setAttribute("aria-expanded", String(nowOpen));
      detailRow.hidden = !nowOpen;
      tr.classList.toggle("is-open", nowOpen);
      if (nowOpen) state.open.add(r.id);
      else state.open.delete(r.id);
    });
    rows.push(tr, detailRow);
  }
  body.replaceChildren(...rows);
  for (const r of state.requests) state.seen.add(r.id);
  // Rows that have left the board no longer need their mark.
  const onBoard = new Set(state.requests.map((r) => r.id));
  for (const id of state.unnoticed) if (!onBoard.has(id)) state.unnoticed.delete(id);
  state.firstLoad = false;
}

// ---------- banner, sign-in ----------

function showBanner(text) {
  const b = $("banner");
  b.textContent = text;
  b.hidden = false;
}

function hideBanner() {
  $("banner").hidden = true;
}

function signOut(message = "") {
  clearInterval(state.timer);
  // Answers to loads still in flight are dropped, and nothing of the last view stays in the page.
  state.loadSeq++;
  state.overview = null;
  state.requests = [];
  state.open.clear();
  for (const id of ["budget-list", "pii-list", "history", "cost-body", "cost-foot", "board-body"]) $(id).replaceChildren();
  sessionStorage.removeItem(TOKEN_KEY);
  state.token = "";
  document.body.dataset.state = "signed-out";
  const input = $("token");
  input.value = "";
  $("signin-error").textContent = message;
  input.setAttribute("aria-invalid", message ? "true" : "false");
  input.focus();
}

function signIn(token) {
  state.token = token;
  sessionStorage.setItem(TOKEN_KEY, token);
  document.body.dataset.state = "signed-in";
  state.firstLoad = true;
  state.seen.clear();
  state.unnoticed.clear();
  state.pick = "";
  load();
  schedule();
}

// ---------- wiring ----------

document.addEventListener("DOMContentLoaded", () => {
  $("signin-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const token = $("token").value.trim();
    if (token.length < 16) {
      $("signin-error").textContent = "The admin token is at least 16 characters long.";
      $("token").setAttribute("aria-invalid", "true");
      return;
    }
    $("signin-error").textContent = "";
    signIn(token);
  });
  $("signout").addEventListener("click", () => signOut());
  $("refresh").addEventListener("click", () => load());
  $("board-more").addEventListener("click", () => {
    state.showAll = !state.showAll;
    renderBoard();
  });
  $("month").addEventListener("change", (event) => {
    // Picking the current month means "follow the current month" again.
    state.pick = event.target.value === state.currentMonth ? "" : event.target.value;
    load();
  });
  for (const th of document.querySelectorAll("#cost-table th")) {
    th.querySelector("button").addEventListener("click", () => {
      const key = th.dataset.key;
      const numeric = th.classList.contains("num");
      state.sort = state.sort.key === key ? { key, dir: state.sort.dir === "ascending" ? "descending" : "ascending" } : { key, dir: numeric ? "descending" : "ascending" };
      if (state.overview) renderCost();
    });
  }
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && state.token) load();
  });

  if (state.token) signIn(state.token);
  else signOut();
});

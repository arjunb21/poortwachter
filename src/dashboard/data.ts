/**
 * The numbers the dashboard shows, built from the database and the config.
 * Only aggregates and ids: nothing here carries request content.
 */
import { PLACEHOLDER_LABELS, type PiiType } from "@waakhond/detector";
import { budgetLevel, percentUsed } from "../budget.ts";
import type { Budget, Config } from "../config.ts";
import type { Store } from "../storage/store.ts";

export type BudgetStatus = "ok" | "warning" | "exceeded";

/** The order the types are shown in: the most common first. */
export const PII_TYPES: readonly PiiType[] = ["PERSOON", "BSN", "IBAN", "EMAIL", "TELEFOON", "ADRES", "POSTCODE", "GEBOORTEDATUM"];

export interface Overview {
  month: string;
  /** The month it is now (UTC). The page follows it until someone picks an earlier month. */
  currentMonth: string;
  /** The months the page offers, newest first: the six months ending with the current one. */
  months: string[];
  currency: string;
  generatedAt: number;
  totals: { costEur: number; requests: number; errors: number; piiItems: number };
  /** Total cost of the six months ending with `month`, oldest first. */
  history: { month: string; costEur: number }[];
  clients: {
    id: string;
    name: string;
    budgetEur: number;
    warnAtPercent: number;
    spentEur: number;
    /** Whole percent of the budget used, rounded down: the same number as the gateway's warning header. */
    percentUsed: number;
    status: BudgetStatus;
    projects: { id: string; name: string; budgetEur: number | null; spentEur: number; percentUsed: number | null; requests: number; status: BudgetStatus | null }[];
  }[];
  usage: ReturnType<Store["usageByProject"]>;
  pii: Record<PiiType, number>;
  /** The placeholder label each type gets in this gateway's language, e.g. PERSOON or PERSON. */
  placeholderLabels: Record<PiiType, string>;
}

/** The level for an amount spent in micro-units: the same rule the gateway enforces. */
export function budgetStatus(spentMicros: number, budget: Budget): BudgetStatus {
  return budgetLevel(spentMicros, budget);
}

/** "2026-12" -> ["2026-07", ..., "2026-12"] */
export function previousMonths(month: string, count: number): string[] {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return Array.from({ length: count }, (_, i) => new Date(Date.UTC(y, m - 1 - (count - 1 - i), 1)).toISOString().slice(0, 7));
}

export function buildOverview(store: Store, config: Config, month: string, now: number): Overview {
  const usage = store.usageByProject(month);
  // Sum whole micro-units and divide once, exactly like the budget check in the gateway: adding
  // rounded euro amounts could land a hair under a budget that the gateway already enforces.
  const microsBy = (clientId: string, projectId?: string) =>
    usage.filter((u) => u.clientId === clientId && (projectId === undefined || u.projectId === projectId)).reduce((sum, u) => sum + u.costMicros, 0);
  const requestsBy = (clientId: string, projectId: string) =>
    usage.filter((u) => u.clientId === clientId && u.projectId === projectId).reduce((sum, u) => sum + u.requests, 0);

  const clients = config.clients.map((c) => {
    const micros = microsBy(c.id);
    return {
      id: c.id,
      name: c.name,
      budgetEur: c.budget.monthly,
      warnAtPercent: c.budget.warnAtPercent,
      spentEur: micros / 1_000_000,
      percentUsed: percentUsed(micros, c.budget),
      status: budgetStatus(micros, c.budget),
      projects: c.projects.map((p) => {
        const spent = microsBy(c.id, p.id);
        return {
          id: p.id,
          name: p.name,
          budgetEur: p.budget?.monthly ?? null,
          spentEur: spent / 1_000_000,
          percentUsed: p.budget ? percentUsed(spent, p.budget) : null,
          requests: requestsBy(c.id, p.id),
          status: p.budget ? budgetStatus(spent, p.budget) : null,
        };
      }),
    };
  });

  const piiCounts = store.piiTotals(month);
  const pii = Object.fromEntries(PII_TYPES.map((t) => [t, piiCounts[t] ?? 0])) as Record<PiiType, number>;
  const months = previousMonths(month, 6);
  const costs = store.monthlyCost(months);

  const currentMonth = new Date(now).toISOString().slice(0, 7);

  return {
    month,
    currentMonth,
    months: previousMonths(currentMonth, 6).reverse(),
    currency: config.prices.currency,
    generatedAt: now,
    totals: {
      costEur: usage.reduce((sum, u) => sum + u.costMicros, 0) / 1_000_000,
      requests: usage.reduce((sum, u) => sum + u.requests, 0),
      errors: usage.reduce((sum, u) => sum + u.errors, 0),
      piiItems: Object.values(pii).reduce((a, b) => a + b, 0),
    },
    history: months.map((m) => ({ month: m, costEur: costs[m] ?? 0 })),
    clients,
    usage,
    pii,
    placeholderLabels: PLACEHOLDER_LABELS[config.privacy.placeholderLanguage],
  };
}

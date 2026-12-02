/**
 * Budget levels, computed in whole micro-units (millionths of the currency).
 *
 * The gateway (which sends the warning header and refuses with 402) and the dashboard (which shows
 * the level) both use these functions, so they can never disagree by a rounding error.
 */
import type { Budget } from "./config.ts";

export type BudgetLevel = "ok" | "warning" | "exceeded";

export const toMicros = (amount: number): number => Math.round(amount * 1_000_000);

export function budgetLevel(spentMicros: number, budget: Budget): BudgetLevel {
  const limit = toMicros(budget.monthly);
  if (spentMicros >= limit) return "exceeded";
  if (spentMicros * 100 >= limit * budget.warnAtPercent) return "warning";
  return "ok";
}

/** Whole percent of the budget used, rounded down (99.6% is 99%: not yet the limit). */
export function percentUsed(spentMicros: number, budget: Budget): number {
  const limit = toMicros(budget.monthly);
  return limit > 0 ? Math.floor((spentMicros * 100) / limit) : 0;
}

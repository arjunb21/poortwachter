import type { FastifyInstance } from "fastify";
import type { Config } from "../config.ts";
import type { Store } from "../storage/store.ts";

export interface DashboardOptions {
  store: Store;
  config: Config;
  adminToken: string;
}

/** Placeholder until Phase 3 builds the dashboard. */
export function registerDashboard(_app: FastifyInstance, _options: DashboardOptions): void {
  // Built in Phase 3.
}

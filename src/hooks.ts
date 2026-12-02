/**
 * What the request pipeline needs from the outside world: who is calling, may
 * they spend more, and where to record what happened. Storage (Phase 2)
 * implements this with SQLite; tests use a small in-memory version.
 */
import type { Attempt, Route } from "./router.ts";
import type { PiiCounts } from "./privacy/redactor.ts";
import type { ChatMessage, Usage } from "./types.ts";

export interface Caller {
  keyId: string;
  clientId: string;
  projectId: string;
}

export interface BudgetStatus {
  /** Set when spending has passed the warning threshold; sent to the app as a header. */
  warning?: string;
}

/** Everything known about one request once it has finished. Holds redacted content only. */
export interface RequestRecord {
  id: string;
  startedAt: number;
  caller: Caller;
  endpoint: "openai" | "anthropic";
  modelRequested: string;
  stream: boolean;
  route: Route | undefined;
  attempts: Attempt[];
  httpStatus: number;
  errorCode: string | undefined;
  latencyMs: number;
  usage: Usage | undefined;
  piiCounts: PiiCounts;
  /** The messages exactly as the provider saw them: placeholders, no real values. */
  redactedMessages: ChatMessage[] | undefined;
  /** The provider's reply with placeholders, and any new personal data in it masked. */
  redactedResponse: string | undefined;
}

export interface GatewayHooks {
  authenticate(key: string | undefined): Caller | Promise<Caller>;
  checkBudget(caller: Caller): BudgetStatus | Promise<BudgetStatus>;
  record(record: RequestRecord): void | Promise<void>;
}

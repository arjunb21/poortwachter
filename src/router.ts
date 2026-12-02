/**
 * Picks a provider for each request and fails over to the next one in the
 * configured order when a provider is down.
 *
 * - A provider that failed is put in a short cooldown and tried last until it
 *   ends, so a dead provider does not slow down every request.
 * - Failover happens only for errors another provider could fix (unreachable,
 *   timeout, 429, 5xx...). If a provider rejects the request itself (400), the
 *   others would too, so the error goes straight back to the app.
 * - A stream can fail over only before its first event. After that the app has
 *   already received text, and switching provider would splice two answers.
 */
import { GatewayError } from "./errors.ts";
import { ProviderError, type Provider } from "./providers/types.ts";
import type { ChatRequest, ChatResult, StreamEvent } from "./types.ts";

export interface Route {
  provider: string;
  model: string;
}

export interface Attempt extends Route {
  /** Why this route was not used; absent for the route that answered. */
  error?: string;
}

export interface RouterOptions {
  cooldownMs: number;
  now?: () => number;
}

export class Router {
  readonly #models: Map<string, Route[]>;
  readonly #providers: ReadonlyMap<string, Provider>;
  readonly #cooldownMs: number;
  readonly #now: () => number;
  /** provider name -> time until which it is cooling down */
  readonly #coolingUntil = new Map<string, number>();

  constructor(models: readonly { name: string; routes: Route[] }[], providers: ReadonlyMap<string, Provider>, options: RouterOptions) {
    this.#models = new Map(models.map((m) => [m.name, m.routes]));
    this.#providers = providers;
    this.#cooldownMs = options.cooldownMs;
    this.#now = options.now ?? Date.now;
  }

  has(model: string): boolean {
    return this.#models.has(model);
  }

  modelNames(): string[] {
    return [...this.#models.keys()];
  }

  async complete(model: string, request: ChatRequest, signal: AbortSignal): Promise<{ result: ChatResult; route: Route; attempts: Attempt[] }> {
    const attempts: Attempt[] = [];
    for (const route of this.#order(model)) {
      try {
        const result = await this.#provider(route).complete({ model: route.model, request, signal });
        attempts.push({ ...route });
        return { result, route, attempts };
      } catch (err) {
        this.#handle(err, route, attempts, signal);
      }
    }
    throw allFailed(attempts);
  }

  /**
   * Opens a stream, failing over until a provider delivers its first event.
   * `events` then yields that first event and the rest of the stream.
   */
  async stream(model: string, request: ChatRequest, signal: AbortSignal): Promise<{ events: AsyncIterable<StreamEvent>; route: Route; attempts: Attempt[] }> {
    const attempts: Attempt[] = [];
    for (const route of this.#order(model)) {
      const iterator = this.#provider(route).stream({ model: route.model, request, signal })[Symbol.asyncIterator]();
      let first: IteratorResult<StreamEvent>;
      try {
        first = await iterator.next();
      } catch (err) {
        this.#handle(err, route, attempts, signal);
        continue;
      }
      attempts.push({ ...route });
      return { events: replay(first, iterator), route, attempts };
    }
    throw allFailed(attempts);
  }

  #order(model: string): Route[] {
    const routes = this.#models.get(model);
    if (!routes) throw new GatewayError(404, "model_not_found", "The requested model is not configured on this gateway.");
    const now = this.#now();
    const cooling = (r: Route) => (this.#coolingUntil.get(r.provider) ?? 0) > now;
    // Stable: healthy routes keep their configured order and go first.
    return [...routes.filter((r) => !cooling(r)), ...routes.filter(cooling)];
  }

  #provider(route: Route): Provider {
    const p = this.#providers.get(route.provider);
    if (!p) throw new GatewayError(500, "internal_error", "A configured provider is missing.");
    return p;
  }

  /** Record a failed attempt; rethrow unless failing over makes sense. */
  #handle(err: unknown, route: Route, attempts: Attempt[], signal: AbortSignal): void {
    if (signal.aborted) {
      // The call was already sent, so the provider may bill it: report which route it was.
      attempts.push({ ...route, error: "cancelled by the app" });
      throw Object.assign(new GatewayError(499, "client_closed", "The request was cancelled."), { attempts, route });
    }
    if (!(err instanceof ProviderError)) throw err;
    attempts.push({ ...route, error: err.message });
    if (!err.retryable) {
      throw new GatewayError(err.status === 413 ? 413 : 400, err.status === 413 ? "request_too_large" : "provider_error", "The provider rejected the request.");
    }
    this.#coolingUntil.set(route.provider, this.#now() + this.#cooldownMs);
  }
}

function allFailed(attempts: Attempt[]): GatewayError {
  const err = new GatewayError(502, "providers_unavailable", "No AI provider could answer this request. Try again later.");
  return Object.assign(err, { attempts });
}

async function* replay(first: IteratorResult<StreamEvent>, rest: AsyncIterator<StreamEvent>): AsyncGenerator<StreamEvent> {
  if (first.done) return;
  yield first.value;
  for (;;) {
    const next = await rest.next();
    if (next.done) return;
    yield next.value;
  }
}

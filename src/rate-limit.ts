/**
 * A per-key sliding-window rate limiter, kept in memory.
 *
 * It runs after authentication, so the limit is per virtual key (per app), not
 * per IP address. Several gateway instances would each keep their own count.
 */
export class RateLimiter {
  readonly #limit: number;
  readonly #windowMs: number;
  readonly #now: () => number;
  readonly #hits = new Map<string, number[]>();

  constructor(perMinute: number, now: () => number = Date.now) {
    this.#limit = perMinute;
    this.#windowMs = 60_000;
    this.#now = now;
  }

  /** Counts a request; returns how many seconds to wait if it is over the limit, else 0. */
  take(key: string): number {
    const now = this.#now();
    const recent = (this.#hits.get(key) ?? []).filter((t) => t > now - this.#windowMs);
    const wait = this.#wait(recent, now);
    if (wait > 0) {
      this.#hits.set(key, recent);
      return wait;
    }
    recent.push(now);
    this.#hits.set(key, recent);
    if (this.#hits.size > 10_000) this.#sweep(now);
    return 0;
  }

  /** Like take, but without counting anything: is this key over the limit right now? */
  peek(key: string): number {
    const now = this.#now();
    return this.#wait((this.#hits.get(key) ?? []).filter((t) => t > now - this.#windowMs), now);
  }

  #wait(recent: number[], now: number): number {
    if (recent.length < this.#limit) return 0;
    const oldest = recent[0] ?? now;
    return Math.max(1, Math.ceil((oldest + this.#windowMs - now) / 1000));
  }

  #sweep(now: number): void {
    for (const [k, times] of this.#hits) if (times.every((t) => t <= now - this.#windowMs)) this.#hits.delete(k);
  }
}

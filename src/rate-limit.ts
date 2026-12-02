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
  readonly #maxKeys: number;
  readonly #hits = new Map<string, number[]>();
  #lastSweep = Number.NEGATIVE_INFINITY;

  constructor(perMinute: number, now: () => number = Date.now, options: { maxKeys?: number } = {}) {
    this.#limit = perMinute;
    this.#windowMs = 60_000;
    this.#now = now;
    this.#maxKeys = options.maxKeys ?? 10_000;
  }

  /** How many keys are being tracked. */
  get size(): number {
    return this.#hits.size;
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
    if (this.#hits.size > this.#maxKeys) this.#shrink(now);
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

  /**
   * Keeps memory bounded. Expired keys are swept at most once a second (a sweep walks every key, so
   * sweeping on every request would let a flood of new keys make each request slower). If the map is
   * still too big, the oldest keys are dropped: their counts start again, which only matters to
   * someone who already controls more addresses than the cap.
   */
  #shrink(now: number): void {
    if (now - this.#lastSweep >= 1000) {
      this.#lastSweep = now;
      for (const [k, times] of this.#hits) if (times.every((t) => t <= now - this.#windowMs)) this.#hits.delete(k);
    }
    for (const k of this.#hits.keys()) {
      if (this.#hits.size <= this.#maxKeys) break;
      this.#hits.delete(k);
    }
  }
}

/**
 * The key to rate-limit a client address by. IPv4 addresses are used as they are; IPv6 addresses are
 * grouped by their /64 prefix, because one machine is usually given a whole /64 and could otherwise
 * use a new address for every request.
 */
export function clientKey(ip: string): string {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped?.[1]) return mapped[1];
  if (!ip.includes(":")) return ip;
  const [head = "", tail] = (ip.toLowerCase().split("%")[0] ?? "").split("::");
  const left = head === "" ? [] : head.split(":");
  const right = tail === undefined || tail === "" ? [] : tail.split(":");
  const groups = tail === undefined ? left : [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

import { isIP } from "node:net";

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
  const address = (ip.split("%")[0] ?? ip).toLowerCase(); // drop a zone id such as %eth0
  const version = isIP(address);
  if (version === 4) return address;
  if (version !== 6) return ip;
  const g = ipv6Groups(address);
  // An IPv4-mapped address (::ffff:0:0/96), in any spelling, is that IPv4 client.
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) {
    const [hi = 0, lo = 0] = g.slice(6);
    return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  }
  return `${g.slice(0, 4).map((x) => x.toString(16)).join(":")}::/64`;
}

/** The eight 16-bit groups of a valid IPv6 address (an IPv4 tail counts as two groups). */
function ipv6Groups(address: string): number[] {
  let text = address;
  const v4 = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(text);
  if (v4) {
    const [a, b, c, d] = v4.slice(1).map(Number) as [number, number, number, number];
    text = `${text.slice(0, v4.index)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head = "", tail] = text.split("::");
  const left = head === "" ? [] : head.split(":");
  const right = tail === undefined || tail === "" ? [] : tail.split(":");
  const fill = tail === undefined ? [] : Array<string>(8 - left.length - right.length).fill("0");
  return [...left, ...fill, ...right].map((x) => parseInt(x, 16));
}

import { describe, expect, it } from "vitest";
import { RateLimiter, clientKey } from "../src/rate-limit.ts";

describe("RateLimiter", () => {
  it("allows up to the limit per minute, per key, then asks to wait", () => {
    let now = 0;
    const rl = new RateLimiter(2, () => now);
    expect(rl.take("a")).toBe(0);
    expect(rl.take("a")).toBe(0);
    expect(rl.take("a")).toBe(60);
    expect(rl.take("b")).toBe(0);
    now = 30_000;
    expect(rl.take("a")).toBe(30);
    now = 60_001;
    expect(rl.take("a")).toBe(0);
  });

  it("peek says whether a key is over the limit without counting a request", () => {
    let now = 0;
    const limiter = new RateLimiter(2, () => now);
    expect(limiter.peek("ip")).toBe(0);
    limiter.take("ip");
    limiter.take("ip");
    expect(limiter.peek("ip")).toBe(60);
    expect(limiter.peek("ip")).toBe(60);
    now = 60_001;
    expect(limiter.peek("ip")).toBe(0);
  });

  it("keeps at most maxKeys keys, so a flood of new keys cannot grow memory without limit", () => {
    let now = 0;
    const limiter = new RateLimiter(10, () => now, { maxKeys: 100 });
    for (let i = 0; i < 5_000; i++) {
      limiter.take(`ip-${i}`);
      now += 1; // all still inside the window, so nothing expires on its own
    }
    expect(limiter.size).toBeLessThanOrEqual(100);
  });

  it("still forgets expired keys", () => {
    let now = 0;
    const limiter = new RateLimiter(10, () => now, { maxKeys: 100 });
    for (let i = 0; i < 50; i++) limiter.take(`old-${i}`);
    now = 120_000;
    for (let i = 0; i < 60; i++) limiter.take(`new-${i}`);
    expect(limiter.size).toBe(60);
  });
});

describe("clientKey", () => {
  it("keeps IPv4 addresses as they are, and unwraps IPv4-mapped IPv6", () => {
    expect(clientKey("203.0.113.7")).toBe("203.0.113.7");
    expect(clientKey("::ffff:203.0.113.7")).toBe("203.0.113.7");
  });

  it("groups IPv6 addresses by their /64, since one machine can use a whole /64", () => {
    expect(clientKey("2001:db8:1:2:aaaa::1")).toBe(clientKey("2001:db8:1:2:bbbb:cccc:dddd:eeee"));
    expect(clientKey("2001:db8:1:2::1")).toBe("2001:db8:1:2::/64");
    expect(clientKey("2001:db8:1:3::1")).not.toBe(clientKey("2001:db8:1:2::1"));
    expect(clientKey("::1")).toBe("0:0:0:0::/64");
  });
});

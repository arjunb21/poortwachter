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

  it("does not walk every key on every request while flooded with fresh keys", () => {
    let now = 0;
    const limiter = new RateLimiter(10, () => now, { maxKeys: 10_000 });
    const started = performance.now();
    for (let i = 0; i < 100_000; i++) {
      limiter.take(`ip-${i}`);
      now += 1;
    }
    // Sweeping 10,000 keys on each of 100,000 requests takes seconds; at most once a second it is instant.
    expect(performance.now() - started).toBeLessThan(1_000);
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

  it("unwraps IPv4-mapped addresses in every spelling, so they do not all share one bucket", () => {
    expect(clientKey("::ffff:cb00:7107")).toBe("203.0.113.7");
    expect(clientKey("0:0:0:0:0:ffff:203.0.113.7")).toBe("203.0.113.7");
    expect(clientKey("::FFFF:203.0.113.7")).toBe("203.0.113.7");
    expect(clientKey("::ffff:cb00:7108")).not.toBe(clientKey("::ffff:cb00:7107"));
  });

  it("handles uppercase, zone ids and embedded IPv4 tails", () => {
    expect(clientKey("2001:DB8:1:2::1")).toBe("2001:db8:1:2::/64");
    expect(clientKey("fe80::1%eth0")).toBe("fe80:0:0:0::/64");
    expect(clientKey("64:ff9b::1.2.3.4")).toBe("64:ff9b:0:0::/64");
    expect(clientKey("2001:db8:1:2:3:4:1.2.3.4")).toBe("2001:db8:1:2::/64");
  });

  it("keeps anything that is not an IP address as it is", () => {
    expect(clientKey("not-an-ip")).toBe("not-an-ip");
  });
});

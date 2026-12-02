import { describe, expect, it } from "vitest";
import { RateLimiter } from "../src/rate-limit.ts";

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
});

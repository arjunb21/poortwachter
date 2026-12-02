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
});

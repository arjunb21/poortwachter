import { describe, expect, it } from "vitest";
import { GatewayError } from "../src/errors.ts";
import { Router } from "../src/router.ts";
import { ProviderError, type Provider, type ProviderCall } from "../src/providers/types.ts";
import type { ChatRequest, StreamEvent } from "../src/types.ts";

const usage = { inputTokens: 1, outputTokens: 1, estimated: false };
const request: ChatRequest = { model: "assistant", stream: false, messages: [{ role: "user", content: "hoi" }] };

/** A provider whose behaviour the test controls, and which remembers what it was asked. */
class FakeProvider implements Provider {
  calls: ProviderCall[] = [];
  readonly name: string;
  behaviour: "ok" | "down" | "rejects" | "fails-mid-stream";
  constructor(name: string, behaviour: FakeProvider["behaviour"]) {
    this.name = name;
    this.behaviour = behaviour;
  }
  async complete(call: ProviderCall) {
    this.calls.push(call);
    if (this.behaviour === "down") throw new ProviderError(`${this.name} could not be reached`, { retryable: true });
    if (this.behaviour === "rejects") throw ProviderError.fromStatus(this.name, 400);
    return { text: `answer from ${this.name}`, finishReason: "stop" as const, usage };
  }
  async *stream(call: ProviderCall): AsyncGenerator<StreamEvent> {
    this.calls.push(call);
    if (this.behaviour === "down") throw new ProviderError(`${this.name} could not be reached`, { retryable: true });
    yield { type: "text", text: `from ${this.name}` };
    if (this.behaviour === "fails-mid-stream") throw new ProviderError("broken", { retryable: false });
    yield { type: "done", finishReason: "stop", usage };
  }
}

function setup(...behaviours: FakeProvider["behaviour"][]) {
  const providers = behaviours.map((b, i) => new FakeProvider(`p${i + 1}`, b));
  const router = new Router(
    [{ name: "assistant", routes: providers.map((p) => ({ provider: p.name, model: `${p.name}-model` })) }],
    new Map(providers.map((p) => [p.name, p])),
    { cooldownMs: 30_000, now: () => 0 },
  );
  return { router, providers };
}

describe("Router", () => {
  it("uses the first route when it works", async () => {
    const { router, providers } = setup("ok", "ok");
    const out = await router.complete("assistant", request, AbortSignal.timeout(1000));
    expect(out.result.text).toBe("answer from p1");
    expect(out.route).toEqual({ provider: "p1", model: "p1-model" });
    expect(providers[1]!.calls).toHaveLength(0);
    expect(providers[0]!.calls[0]!.model).toBe("p1-model");
  });

  it("fails over to the next provider when the first is down, and reports the attempts", async () => {
    const { router } = setup("down", "ok");
    const out = await router.complete("assistant", request, AbortSignal.timeout(1000));
    expect(out.result.text).toBe("answer from p2");
    expect(out.attempts).toEqual([
      { provider: "p1", model: "p1-model", error: "p1 could not be reached" },
      { provider: "p2", model: "p2-model" },
    ]);
  });

  it("answers 502 when every provider is down", async () => {
    const { router } = setup("down", "down");
    const err = await router.complete("assistant", request, AbortSignal.timeout(1000)).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GatewayError);
    expect((err as GatewayError).status).toBe(502);
    expect((err as GatewayError).code).toBe("providers_unavailable");
  });

  it("does not fail over when the provider rejects the request itself", async () => {
    const { router, providers } = setup("rejects", "ok");
    const err = await router.complete("assistant", request, AbortSignal.timeout(1000)).catch((e: unknown) => e);
    expect((err as GatewayError).status).toBe(400);
    expect(providers[1]!.calls).toHaveLength(0);
  });

  it("skips a provider that failed recently, until its cooldown ends", async () => {
    let now = 0;
    const providers = [new FakeProvider("p1", "down"), new FakeProvider("p2", "ok")];
    const router = new Router(
      [{ name: "assistant", routes: providers.map((p) => ({ provider: p.name, model: "m" })) }],
      new Map(providers.map((p) => [p.name, p])),
      { cooldownMs: 30_000, now: () => now },
    );
    await router.complete("assistant", request, AbortSignal.timeout(1000));
    providers[0]!.behaviour = "ok";
    now = 10_000;
    expect((await router.complete("assistant", request, AbortSignal.timeout(1000))).route.provider).toBe("p2");
    expect(providers[0]!.calls).toHaveLength(1);
    now = 31_000;
    expect((await router.complete("assistant", request, AbortSignal.timeout(1000))).route.provider).toBe("p1");
  });

  it("still tries a cooling-down provider when nothing else is left", async () => {
    let now = 0;
    const p = new FakeProvider("p1", "down");
    const router = new Router([{ name: "assistant", routes: [{ provider: "p1", model: "m" }] }], new Map([["p1", p]]), { cooldownMs: 30_000, now: () => now });
    await router.complete("assistant", request, AbortSignal.timeout(1000)).catch(() => undefined);
    p.behaviour = "ok";
    now = 1;
    expect((await router.complete("assistant", request, AbortSignal.timeout(1000))).result.text).toBe("answer from p1");
  });

  it("answers 404 for a model name that is not configured", async () => {
    const { router } = setup("ok");
    const err = await router.complete("gpt-unknown", request, AbortSignal.timeout(1000)).catch((e: unknown) => e);
    expect((err as GatewayError).status).toBe(404);
    expect((err as GatewayError).message).not.toContain("gpt-unknown");
  });

  it("fails over a stream when the first provider fails before sending anything", async () => {
    const { router } = setup("down", "ok");
    const out = await router.stream("assistant", { ...request, stream: true }, AbortSignal.timeout(1000));
    const events: StreamEvent[] = [];
    for await (const e of out.events) events.push(e);
    expect(events[0]).toEqual({ type: "text", text: "from p2" });
    expect(out.route.provider).toBe("p2");
  });

  it("does not fail over a stream once text has been sent (the error is passed on)", async () => {
    const { router, providers } = setup("fails-mid-stream", "ok");
    const out = await router.stream("assistant", { ...request, stream: true }, AbortSignal.timeout(1000));
    const events: StreamEvent[] = [];
    await expect(
      (async () => {
        for await (const e of out.events) events.push(e);
      })(),
    ).rejects.toBeInstanceOf(ProviderError);
    expect(events).toEqual([{ type: "text", text: "from p1" }]);
    expect(providers[1]!.calls).toHaveLength(0);
  });
});

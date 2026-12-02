import { describe, expect, it } from "vitest";
import { RequestRedactor } from "../src/privacy/redactor.ts";
import type { ChatRequest } from "../src/types.ts";

const request = (): ChatRequest => ({
  model: "assistant",
  stream: false,
  stop: ["Sanne de Vries:"],
  messages: [
    { role: "system", content: "Je helpt de HR-afdeling. Contact: hr@example.nl" },
    { role: "user", content: "Mijn collega Sanne de Vries (BSN 111222333) woont op Kerkstraat 12, 1234 AB Utrecht." },
    { role: "assistant", content: "Wat wil je weten over Sanne de Vries?" },
    { role: "user", content: "Maak een betaalverzoek naar NL91ABNA0417164300, bel 06-12345678." },
  ],
});

const RAW = ["Sanne de Vries", "111222333", "Kerkstraat 12", "1234 AB", "hr@example.nl", "NL91ABNA0417164300", "06-12345678"];

describe("RequestRedactor", () => {
  it("removes every planted value from every message and the stop sequences", () => {
    const r = new RequestRedactor({ language: "nl" });
    const { request: out } = r.redact(request());
    const json = JSON.stringify(out);
    for (const raw of RAW) expect(json).not.toContain(raw);
    expect(out.messages[1]!.content).toContain("[PERSOON_1]");
    expect(out.stop).toEqual(["[PERSOON_1]:"]);
  });

  it("gives the same value the same placeholder in every message", () => {
    const r = new RequestRedactor({ language: "nl" });
    const { request: out } = r.redact(request());
    expect(out.messages[2]!.content).toBe("Wat wil je weten over [PERSOON_1]?");
  });

  it("counts removed items per type", () => {
    const r = new RequestRedactor({ language: "nl" });
    const { counts } = r.redact(request());
    expect(counts).toMatchObject({ PERSOON: 3, BSN: 1, IBAN: 1, EMAIL: 1, TELEFOON: 1, POSTCODE: 1, ADRES: 1 });
  });

  it("leaves the caller's request object untouched", () => {
    const original = request();
    new RequestRedactor({ language: "nl" }).redact(original);
    expect(original.messages[1]!.content).toContain("Sanne de Vries");
  });

  it("restores placeholders in the reply", () => {
    const r = new RequestRedactor({ language: "nl" });
    r.redact(request());
    expect(r.restore("Ik maak 50 euro over naar [IBAN_1] voor [PERSOON_1].")).toBe(
      "Ik maak 50 euro over naar NL91ABNA0417164300 voor Sanne de Vries.",
    );
  });

  it("uses English placeholders when configured", () => {
    const r = new RequestRedactor({ language: "en" });
    const { request: out } = r.redact(request());
    expect(out.messages[3]!.content).toContain("[PHONE_1]");
  });

  it("hands out a stream restorer that knows the issued placeholders", () => {
    const r = new RequestRedactor({ language: "nl" });
    r.redact(request());
    const s = r.streamRestorer();
    expect(s.push("Hoi [PERS") + s.push("OON_1]!") + s.flush()).toBe("Hoi Sanne de Vries!");
  });

  it("masks personal data in provider output for the log, without changing what the client sees", () => {
    const r = new RequestRedactor({ language: "nl" });
    r.redact(request());
    const reply = "Prima, ik mail [PERSOON_1] op pieter.jansen@example.com en bel 020-7654321.";
    const logged = r.maskForLog(reply);
    expect(logged).not.toContain("pieter.jansen@example.com");
    expect(logged).not.toContain("020-7654321");
    expect(logged).toContain("[PERSOON_1]");
    expect(r.restore(reply)).toBe("Prima, ik mail Sanne de Vries op pieter.jansen@example.com en bel 020-7654321.");
  });
});

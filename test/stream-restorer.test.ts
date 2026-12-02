import { PLACEHOLDER_LABELS, Pseudonymizer } from "@waakhond/detector";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { StreamRestorer } from "../src/privacy/stream-restorer.ts";

/** A pseudonymiser that has issued [PERSOON_1] (Sanne de Vries), [PERSOON_2], [IBAN_1] and [PERSOON_12]. */
function setup() {
  const p = new Pseudonymizer();
  const names = ["Sanne de Vries", "Pieter Jansen", "Fatima el Amrani", "Joost Bakker", "Lotte Visser", "Daan Smit", "Emma Mulder", "Bram de Boer", "Noor Kok", "Sem Peters", "Julia Hendriks", "Thijs Dekker"];
  const issued = new Set<string>();
  for (const n of names) for (const r of p.pseudonymize(`Beste ${n},`).replacements) issued.add(r.placeholder);
  for (const r of p.pseudonymize("Rekening NL91ABNA0417164300 graag.").replacements) issued.add(r.placeholder);
  return { p, issued: [...issued] };
}

function runChunks(restorer: StreamRestorer, chunks: string[]): string {
  return chunks.map((c) => restorer.push(c)).join("") + restorer.flush();
}

describe("StreamRestorer", () => {
  it("restores a placeholder that arrives in one chunk", () => {
    const { p, issued } = setup();
    const r = new StreamRestorer((s) => p.restore(s), issued);
    expect(runChunks(r, ["Hallo [PERSOON_1], hoe gaat het?"])).toBe("Hallo Sanne de Vries, hoe gaat het?");
  });

  it("restores a placeholder split over several chunks", () => {
    const { p, issued } = setup();
    const r = new StreamRestorer((s) => p.restore(s), issued);
    expect(runChunks(r, ["Hallo [PER", "SOO", "N_1", "], hoe gaat het?"])).toBe("Hallo Sanne de Vries, hoe gaat het?");
  });

  it("does not emit any part of a placeholder before it is complete", () => {
    const { p, issued } = setup();
    const r = new StreamRestorer((s) => p.restore(s), issued);
    expect(r.push("Hallo [PERS")).toBe("Hallo ");
    expect(r.push("OON_1")).toBe("");
    expect(r.push("] daar")).toBe("Sanne de Vries daar");
  });

  it("waits for more digits before deciding [PERSOON_1 is not [PERSOON_12]", () => {
    const { p, issued } = setup();
    const r = new StreamRestorer((s) => p.restore(s), issued);
    expect(runChunks(r, ["Zie [PERSOON_1", "2] en [PERSOON_1]"])).toBe(p.restore("Zie [PERSOON_12] en [PERSOON_1]"));
  });

  it("restores markdown-escaped and bare placeholders split across chunks", () => {
    const { p, issued } = setup();
    const r = new StreamRestorer((s) => p.restore(s), issued);
    const text = "A \\[PERSOON\\_2\\] en B PERSOON_1 en C [IBAN_1].";
    expect(runChunks(r, [...text])).toBe(p.restore(text));
    expect(p.restore(text)).not.toContain("PERSOON");
  });

  it("does not hold back ordinary text that cannot start a placeholder", () => {
    const { p, issued } = setup();
    const r = new StreamRestorer((s) => p.restore(s), issued);
    expect(r.push("Goedemorgen, alles goed?")).toBe("Goedemorgen, alles goed?");
  });

  it("flushes a dangling partial placeholder unchanged at the end", () => {
    const { p, issued } = setup();
    const r = new StreamRestorer((s) => p.restore(s), issued);
    expect(runChunks(r, ["Einde [PERSOON_"])).toBe("Einde [PERSOON_");
  });

  it("is a pass-through when nothing was pseudonymised", () => {
    const r = new StreamRestorer((s) => s, []);
    expect(r.push("[PERSOON_1")).toBe("[PERSOON_1");
  });

  it("matches restoring the whole text at once, for any way of splitting it (property)", () => {
    const { p, issued } = setup();
    const pieces = fc.constantFrom(
      "[PERSOON_1]", "[PERSOON_12]", "[PERSOON_2]", "[IBAN_1]", "\\[PERSOON\\_1\\]", "PERSOON_1", "PERSOON_12",
      "[PERSOON_99]", "[PERSOON_", "[", "]", "\\", "_", "1", "2", " ", "x", "Hallo ", "ab", "PERSOON", "IBAN_1x", "é", "😀",
    );
    fc.assert(
      fc.property(fc.array(pieces, { maxLength: 30 }), fc.array(fc.nat(), { maxLength: 12 }), (parts, cutSeeds) => {
        const text = parts.join("");
        const cuts = [...new Set(cutSeeds.map((s) => (text.length === 0 ? 0 : s % (text.length + 1))))].sort((a, b) => a - b);
        const chunks: string[] = [];
        let last = 0;
        for (const c of cuts) {
          chunks.push(text.slice(last, c));
          last = c;
        }
        chunks.push(text.slice(last));
        const r = new StreamRestorer((s) => p.restore(s), issued);
        expect(runChunks(r, chunks)).toBe(p.restore(text));
      }),
      { numRuns: 3000 },
    );
  });

  it("handles labels with underscores, escaped one by one (property, English labels)", () => {
    const p = new Pseudonymizer({ labels: PLACEHOLDER_LABELS.en });
    const issued = new Set<string>();
    for (const t of ["Hij is geboren op 12-03-1987.", "Bel 06-12345678 of 020-7654321.", "Beste Sanne de Vries,"]) {
      for (const r of p.pseudonymize(t).replacements) issued.add(r.placeholder);
    }
    expect([...issued]).toEqual(expect.arrayContaining(["[DATE_OF_BIRTH_1]", "[PHONE_2]", "[PERSON_1]"]));
    const pieces = fc.constantFrom(
      "[DATE_OF_BIRTH_1]", "DATE\\_OF_BIRTH\\_1", "\\[DATE\\_OF\\_BIRTH\\_1\\]", "DATE_OF\\_BIRTH_1]", "[PHONE_2]", "PHONE\\_1",
      "[PERSON_1]", "DATE_", "OF_", "BIRTH", "\\", "_", "[", "]", "1", " ", "x",
    );
    fc.assert(
      fc.property(fc.array(pieces, { maxLength: 25 }), fc.array(fc.nat(), { maxLength: 10 }), (parts, cutSeeds) => {
        const text = parts.join("");
        const cuts = [...new Set(cutSeeds.map((c) => (text.length === 0 ? 0 : c % (text.length + 1))))].sort((a, b) => a - b);
        const chunks: string[] = [];
        let last = 0;
        for (const c of cuts) {
          chunks.push(text.slice(last, c));
          last = c;
        }
        chunks.push(text.slice(last));
        const r = new StreamRestorer((t) => p.restore(t), issued);
        expect(runChunks(r, chunks)).toBe(p.restore(text));
      }),
      { numRuns: 3000 },
    );
  });
});

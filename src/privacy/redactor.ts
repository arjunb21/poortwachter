/**
 * Removes Dutch personal data from a chat request and puts it back in the reply.
 *
 * One RequestRedactor lives for exactly one request. It wraps the Waakhond
 * Pseudonymizer, whose mapping (placeholder -> real value) exists only in
 * memory and is dropped with this object when the request ends. Nothing in
 * here is ever written to disk or to a log.
 */
import { PLACEHOLDER_LABELS, Pseudonymizer, placeholderPattern, type PiiType } from "@waakhond/detector";
import type { ChatRequest } from "../types.ts";
import { normalizeText } from "./normalize.ts";
import { StreamRestorer } from "./stream-restorer.ts";

export type PiiCounts = Partial<Record<PiiType, number>>;

export interface RedactorOptions {
  language: "nl" | "en";
}

const ALL_LABELS = [...Object.values(PLACEHOLDER_LABELS.nl), ...Object.values(PLACEHOLDER_LABELS.en)];

export class RequestRedactor {
  readonly #pseudonymizer: Pseudonymizer;
  readonly #issued = new Set<string>();
  /** Placeholders the app itself sent (e.g. in a pasted earlier reply). They are never issued again. */
  readonly #reserved = new Set<string>();

  constructor(options: RedactorOptions) {
    this.#pseudonymizer = new Pseudonymizer({
      labels: PLACEHOLDER_LABELS[options.language],
      isReserved: (placeholder) => this.#reserved.has(placeholder),
    });
  }

  /**
   * Returns a copy of the request with every message and stop sequence
   * pseudonymised, plus how many items of each type were replaced.
   */
  redact(original: ChatRequest): { request: ChatRequest; counts: PiiCounts } {
    // Check (and send on) the flattened text, so odd Unicode spaces and dashes cannot hide a value.
    const request: ChatRequest = { ...original, messages: original.messages.map((m) => ({ role: m.role, content: normalizeText(m.content) })) };
    if (original.stop) request.stop = original.stop.map(normalizeText);
    // Reserve every placeholder that already occurs, in any spelling, so "[PERSOON_1]"
    // can never end up meaning two different people.
    for (const text of [...request.messages.map((m) => m.content), ...(request.stop ?? [])]) {
      for (const m of text.matchAll(placeholderPattern(ALL_LABELS))) this.#reserved.add(`[${(m[1] ?? "").replace(/\\/g, "")}_${m[2] ?? ""}]`);
    }
    const counts: PiiCounts = {};
    const replace = (text: string): string => {
      const result = this.#pseudonymizer.pseudonymize(text);
      for (const r of result.replacements) {
        counts[r.type] = (counts[r.type] ?? 0) + 1;
        this.#issued.add(r.placeholder);
      }
      return result.text;
    };
    const out: ChatRequest = {
      ...request,
      messages: request.messages.map((m) => ({ role: m.role, content: replace(m.content) })),
    };
    if (request.stop) out.stop = request.stop.map(replace);
    return { request: out, counts };
  }

  /** Put the real values back into a complete reply. */
  restore(text: string): string {
    return this.#pseudonymizer.restore(text);
  }

  /** A restorer for a streamed reply, where placeholders can be split over chunks. */
  streamRestorer(): StreamRestorer {
    return new StreamRestorer((t) => this.#pseudonymizer.restore(t), this.#issued);
  }

  /**
   * The provider's reply as it may be stored in the audit log: placeholders stay
   * placeholders, and any *new* personal data the model wrote is masked too.
   * Uses `preview`, so the mapping used for the client's reply is not changed.
   */
  maskForLog(text: string): string {
    return this.#pseudonymizer.preview(text).text;
  }
}

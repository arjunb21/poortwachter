/**
 * Restores placeholders such as `[PERSOON_1]` in a reply that arrives in pieces.
 *
 * The hard part: a placeholder can be split over two chunks ("[PERS" + "OON_1]").
 * If we restored each chunk on its own, the client would see the raw half
 * "[PERS" and the real name would never appear. So the restorer holds back the
 * end of what it has received whenever that end could still grow into a
 * placeholder, and emits it once it is sure.
 *
 * Rule: hold back the longest suffix of the buffer that is a *proper* prefix of
 * some form of an issued placeholder. Everything before that suffix is safe:
 * no placeholder can start there and finish later. Every form the Waakhond
 * restorer accepts is covered: `[PERSOON_1]`, markdown-escaped `\[PERSOON\_1\]`,
 * bare `PERSOON_1`, and the mixed forms in between.
 *
 * Restoring a safe segment on its own must give the same result as restoring
 * the whole text at once. The restorer's pattern looks one character to the
 * left (`\b` before the label) and to the right (`\b` after the number), so
 * each segment is restored together with its neighbours and the neighbours are
 * cut off again. A property test checks this against thousands of random splits.
 */
export class StreamRestorer {
  readonly #restore: (text: string) => string;
  readonly #variants: readonly string[];
  readonly #maxLen: number;
  #buffer = "";
  /** The last character already emitted: left context for the next segment. */
  #prev = "";

  /**
   * @param restore replaces complete placeholders with real values (e.g. `Pseudonymizer.restore`)
   * @param placeholders the placeholders that were issued for this request, e.g. `[PERSOON_1]`
   */
  constructor(restore: (text: string) => string, placeholders: Iterable<string>) {
    this.#restore = restore;
    this.#variants = [...new Set([...placeholders].flatMap(variantsOf))];
    this.#maxLen = Math.max(0, ...this.#variants.map((v) => v.length));
  }

  /** Add a chunk; returns the text that is now safe to send, with placeholders restored. */
  push(chunk: string): string {
    this.#buffer += chunk;
    const hold = this.#holdFrom();
    if (hold === 0) return "";
    const ready = this.#buffer.slice(0, hold);
    const next = this.#buffer.slice(hold, hold + 1);
    this.#buffer = this.#buffer.slice(hold);
    return this.#emit(ready, next);
  }

  /** The stream has ended: return whatever is still held back. */
  flush(): string {
    const rest = this.#buffer;
    this.#buffer = "";
    return rest === "" ? "" : this.#emit(rest, "");
  }

  #emit(segment: string, next: string): string {
    const left = this.#prev;
    const restored = this.#restore(left + segment + next);
    this.#prev = segment.slice(-1);
    // Restoring never changes the neighbours (see the class comment), so cutting them off is exact.
    return restored.slice(left.length, restored.length - next.length);
  }

  /** Index where the held-back suffix starts (buffer length if nothing is held). */
  #holdFrom(): number {
    const buf = this.#buffer;
    const start = Math.max(0, buf.length - this.#maxLen);
    for (let i = start; i < buf.length; i++) {
      const suffix = buf.slice(i);
      if (this.#variants.some((v) => v.length > suffix.length && v.startsWith(suffix))) return i;
    }
    return buf.length;
  }
}

/** Every spelling of `[LABEL_N]` that the Waakhond restorer understands. */
function variantsOf(placeholder: string): string[] {
  const m = /^\[([A-Z_]+)_(\d+)\]$/.exec(placeholder);
  if (!m) return [placeholder];
  const [, label = "", n = ""] = m;
  // Each underscore may be markdown-escaped on its own ("DATE\\_OF_BIRTH").
  let bodies = [""];
  for (const ch of `${label}_${n}`) {
    bodies = ch === "_" ? bodies.flatMap((b) => [`${b}_`, `${b}\\_`]) : bodies.map((b) => b + ch);
  }
  const out: string[] = [];
  for (const open of ["", "[", "\\["]) {
    for (const body of bodies) {
      for (const close of ["", "]", "\\]"]) out.push(open + body + close);
    }
  }
  return out;
}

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
  /** label -> issued numbers, and label -> every prefix of those numbers (e.g. "12" gives "1", "12"). */
  readonly #numbers = new Map<string, Set<string>>();
  readonly #numberPrefixes = new Map<string, Set<string>>();
  /** Longest possible placeholder spelling: no suffix longer than this can still grow into one. */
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
    let maxLen = 0;
    for (const p of placeholders) {
      const m = /^\[([A-Z_]+)_(\d+)\]$/.exec(p);
      if (!m) continue;
      const [, label = "", n = ""] = m;
      if (!this.#numbers.has(label)) {
        this.#numbers.set(label, new Set());
        this.#numberPrefixes.set(label, new Set());
      }
      this.#numbers.get(label)?.add(n);
      for (let i = 1; i <= n.length; i++) this.#numberPrefixes.get(label)?.add(n.slice(0, i));
      // "\[" + label with every "_" escaped + "\_" + digits + "\]"
      maxLen = Math.max(maxLen, 2 + label.length * 2 + 2 + n.length + 2);
    }
    this.#maxLen = maxLen;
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
    if (this.#maxLen === 0) return buf.length;
    for (let i = Math.max(0, buf.length - this.#maxLen); i < buf.length; i++) {
      if (this.#couldGrow(buf.slice(i))) return i;
    }
    return buf.length;
  }

  /**
   * Is `s` a proper prefix of some spelling of an issued placeholder? Checked by
   * walking its structure (opening, label, underscore, number, closing), so the
   * cost does not depend on how many placeholders were issued.
   */
  #couldGrow(s: string): boolean {
    let pos = 0;
    if (s.startsWith("\\[")) pos = 2;
    else if (s.startsWith("[")) pos = 1;
    else if (s === "\\") return true;
    if (pos === s.length) return true;
    const rest = s.slice(pos);
    for (const [label, numbers] of this.#numbers) {
      let i = matchLabel(rest, label);
      if (i === "partial") return true;
      if (i === undefined) continue;
      // The underscore before the number, plain or escaped.
      if (i === rest.length) return true;
      if (rest[i] === "_") i += 1;
      else if (rest[i] === "\\") {
        if (i + 1 === rest.length) return true;
        if (rest[i + 1] !== "_") continue;
        i += 2;
      } else continue;
      if (i === rest.length) return true;
      let j = i;
      while (j < rest.length && rest.charCodeAt(j) >= 48 && rest.charCodeAt(j) <= 57) j++;
      const digits = rest.slice(i, j);
      if (digits === "") continue;
      if (j === rest.length) {
        if (this.#numberPrefixes.get(label)?.has(digits)) return true;
        continue;
      }
      // After a complete number only a closing "\]" can still be unfinished.
      if (numbers.has(digits) && rest.slice(j) === "\\") return true;
    }
    return false;
  }
}

/**
 * Match `label` at the start of `text`, where each "_" inside the label may be
 * written as "\\_". Returns the length matched, "partial" if `text` ends inside
 * the label, or undefined if it does not match.
 */
function matchLabel(text: string, label: string): number | "partial" | undefined {
  let t = 0;
  for (const ch of label) {
    if (t === text.length) return "partial";
    if (ch === "_" && text[t] === "\\") {
      if (t + 1 === text.length) return "partial";
      if (text[t + 1] !== "_") return undefined;
      t += 2;
    } else if (text[t] === ch) {
      t += 1;
    } else {
      return undefined;
    }
  }
  return t;
}

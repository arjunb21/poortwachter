import type { ChatRequest } from "../types.ts";

/**
 * Flattens text before it is checked for personal data.
 *
 * Text pasted from Word, Outlook, PDFs or web pages often holds characters that
 * look like ordinary ones but are not: a no-break space inside an IBAN, a
 * non-breaking hyphen or en dash in a phone number, full-width digits, or an
 * invisible zero-width space inside an e-mail address. The detector's patterns
 * expect plain characters, so without this step such values would slip through
 * to the provider.
 *
 * The gateway sends the normalized text on (not the original), so what the
 * provider sees is exactly what was checked. Line breaks and tabs are kept.
 */
export function normalizeText(text: string): string {
  return (
    text
      // Compatibility forms: full-width digits and letters, ligatures, etc.
      .normalize("NFKC")
      // Every Unicode space separator (no-break, narrow no-break, em space...) becomes a plain space.
      .replace(/\p{Zs}/gu, " ")
      // Hyphens and dashes (U+2010 to U+2015) and the minus sign become "-".
      .replace(/[\u2010-\u2015\u2212]/g, "-")
      // Invisible format characters: soft hyphen, zero-width space/joiners, word joiner, BOM.
      .replace(/\p{Cf}/gu, "")
  );
}

/** The request with every message and stop sequence normalized. */
export function normalizeRequest(request: ChatRequest): ChatRequest {
  const out: ChatRequest = { ...request, messages: request.messages.map((m) => ({ role: m.role, content: normalizeText(m.content) })) };
  if (request.stop) out.stop = request.stop.map(normalizeText);
  return out;
}

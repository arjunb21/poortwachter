/**
 * Synthetic personal data planted in test requests. None of it belongs to a real
 * person: the names are common Dutch names put together at random, the BSNs and
 * IBANs are made up but pass their checksums (so the detector must treat them as
 * real), and the e-mail domains are reserved example domains.
 */
export const PLANTED = {
  PERSOON: ["Sanne de Vries", "Pieter Jansen"],
  BSN: ["111222333", "123456782"],
  IBAN: ["NL91 ABNA 0417 1643 00", "NL76RABO3531517942"],
  EMAIL: ["sanne.devries@example.nl", "pieter@example.com"],
  TELEFOON: ["06-12345678", "+31 20 765 4321"],
  ADRES: ["Kerkstraat 12"],
  POSTCODE: ["1234 AB"],
  GEBOORTEDATUM: ["12-03-1987"],
} as const;

export const PLANTED_VALUES: string[] = Object.values(PLANTED).flat();

export const SYSTEM_TEXT = "Je bent de HR-assistent. Vragen over Pieter Jansen (pieter@example.com) gaan naar zijn manager.";

export const USER_TEXT =
  "Beste Sanne de Vries, je BSN 111222333 en IBAN NL91 ABNA 0417 1643 00 staan in het dossier. " +
  "Mail naar sanne.devries@example.nl of bel 06-12345678. Ze woont op Kerkstraat 12, 1234 AB Utrecht. " +
  "Haar geboortedatum is 12-03-1987. Collega Pieter Jansen heeft BSN 123456782, " +
  "rekening NL76RABO3531517942 en telefoon +31 20 765 4321.";

/**
 * Every way a planted value could appear on the wire: as written, without
 * spaces and punctuation (how a provider might log it), lower-cased, and
 * JSON-escaped. A leak in any of these forms fails the test.
 */
export function leakForms(value: string): string[] {
  const compact = value.replace(/[\s.\-()+]/g, "");
  const forms = new Set([value, value.toLowerCase(), JSON.stringify(value).slice(1, -1)]);
  if (/\d/.test(value) && compact.length >= 6) forms.add(compact);
  return [...forms];
}

/**
 * Returns the planted values that occur in `haystack` in any form. The haystack is
 * first flattened the way a reader would see it (odd Unicode spaces, dashes and
 * invisible characters removed), so "NL91<no-break space>ABNA..." still counts as a leak.
 * Written independently of the gateway's own normalizer on purpose.
 */
export function findLeaks(raw: string, values: readonly string[] = PLANTED_VALUES): string[] {
  const haystack = raw.normalize("NFKC").replace(/\p{Zs}/gu, " ").replace(/[\u2010-\u2015\u2212]/g, "-").replace(/\p{Cf}/gu, "");
  const lower = haystack.toLowerCase();
  const compactHaystack = haystack.replace(/[\s.\-()+]/g, "").toLowerCase();
  return values.filter((v) => leakForms(v).some((f) => lower.includes(f.toLowerCase())) || (/\d/.test(v) && compactHaystack.includes(v.replace(/[\s.\-()+]/g, "").toLowerCase())));
}

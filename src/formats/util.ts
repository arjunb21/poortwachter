import { badRequest } from "../errors.ts";

export function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function requireString(v: unknown, field: string): string {
  if (typeof v !== "string" || v.length === 0 || v.length > 256) throw badRequest(`${field} must be a non-empty string.`);
  return v;
}

export function optionalNumber(v: unknown, field: string): number | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "number" || !Number.isFinite(v)) throw badRequest(`${field} must be a number.`);
  return v;
}

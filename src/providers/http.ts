/** Shared HTTP plumbing for providers: POST JSON, read NDJSON and SSE streams. */
import { ProviderError } from "./types.ts";

export async function post(provider: string, url: string, headers: Record<string, string>, body: unknown, signal: AbortSignal): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
      signal,
      redirect: "error",
    });
  } catch (err) {
    const timedOut = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
    throw new ProviderError(timedOut ? `${provider} did not answer in time` : `${provider} could not be reached`, { retryable: true });
  }
  if (!res.ok) {
    await res.body?.cancel().catch(() => undefined);
    throw ProviderError.fromStatus(provider, res.status);
  }
  return res;
}

export async function readJson(provider: string, res: Response): Promise<Record<string, unknown>> {
  try {
    const value: unknown = await res.json();
    if (typeof value === "object" && value !== null) return value as Record<string, unknown>;
  } catch {
    // fall through
  }
  throw new ProviderError(`${provider} sent a response that is not valid JSON`, { retryable: true });
}

/** Decode a byte stream into lines, however the bytes were split into packets. */
export async function* lines(provider: string, res: Response): AsyncGenerator<string> {
  if (!res.body) throw new ProviderError(`${provider} sent an empty response`, { retryable: true });
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      buffer += decoder.decode(chunk, { stream: true });
      let nl: number;
      while ((nl = buffer.indexOf("\n")) >= 0) {
        yield buffer.slice(0, nl).replace(/\r$/, "");
        buffer = buffer.slice(nl + 1);
      }
    }
  } catch (err) {
    if (err instanceof ProviderError) throw err;
    throw new ProviderError(`${provider} stream was interrupted`, { retryable: false });
  }
  buffer += decoder.decode();
  if (buffer !== "") yield buffer;
}

/** Parse one JSON object per line (Ollama). */
export async function* ndjson(provider: string, res: Response): AsyncGenerator<Record<string, unknown>> {
  for await (const line of lines(provider, res)) {
    if (line.trim() === "") continue;
    yield parseLine(provider, line);
  }
}

export interface SseEvent {
  event: string | undefined;
  data: string;
}

/** Parse Server-Sent Events (OpenAI, Anthropic). */
export async function* sse(provider: string, res: Response): AsyncGenerator<SseEvent> {
  let event: string | undefined;
  let data: string[] = [];
  for await (const line of lines(provider, res)) {
    if (line === "") {
      if (data.length > 0) yield { event, data: data.join("\n") };
      event = undefined;
      data = [];
    } else if (line.startsWith("data:")) {
      data.push(line.slice(5).replace(/^ /, ""));
    } else if (line.startsWith("event:")) {
      event = line.slice(6).trim();
    }
  }
  if (data.length > 0) yield { event, data: data.join("\n") };
}

export function parseLine(provider: string, text: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(text);
    if (typeof value === "object" && value !== null) return value as Record<string, unknown>;
  } catch {
    // fall through
  }
  throw new ProviderError(`${provider} sent a malformed stream event`, { retryable: false });
}

/** Rough token estimate (about 4 characters per token) for providers that report no usage. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export function apiKey(provider: string, envName: string): string {
  const key = process.env[envName];
  if (!key) throw new ProviderError(`${provider} has no API key (environment variable ${envName} is not set)`, { retryable: true });
  return key;
}

export const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

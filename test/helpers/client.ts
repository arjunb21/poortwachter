/** Minimal clients for the gateway's two formats, reading JSON and SSE replies. */
import { TEST_KEY } from "./gateway.ts";

export type ClientFormat = "openai" | "anthropic";

export function bodyFor(format: ClientFormat, system: string, user: string, stream: boolean): Record<string, unknown> {
  return format === "openai"
    ? { model: "assistant", stream, messages: [{ role: "system", content: system }, { role: "user", content: user }] }
    : { model: "assistant", stream, max_tokens: 200, system, messages: [{ role: "user", content: user }] };
}

export async function send(gatewayUrl: string, format: ClientFormat, body: unknown, key = TEST_KEY): Promise<Response> {
  const path = format === "openai" ? "/v1/chat/completions" : "/v1/messages";
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (format === "openai") headers.authorization = `Bearer ${key}`;
  else headers["x-api-key"] = key;
  return fetch(gatewayUrl + path, { method: "POST", headers, body: JSON.stringify(body) });
}

/** The assistant's text from a JSON or SSE reply, plus the raw bytes received. */
export async function replyText(format: ClientFormat, res: Response): Promise<{ text: string; raw: string }> {
  const raw = await res.text();
  if (!(res.headers.get("content-type") ?? "").includes("text/event-stream")) {
    const json = JSON.parse(raw) as Record<string, unknown>;
    if (format === "openai") return { text: (json as { choices: { message: { content: string } }[] }).choices[0]!.message.content, raw };
    return { text: (json as { content: { text: string }[] }).content.map((b) => b.text).join(""), raw };
  }
  let text = "";
  for (const block of raw.split("\n\n")) {
    const data = block.split("\n").find((l) => l.startsWith("data: "))?.slice(6);
    if (!data || data === "[DONE]") continue;
    const ev = JSON.parse(data) as Record<string, unknown>;
    if (format === "openai") text += ((ev.choices as { delta?: { content?: string } }[] | undefined)?.[0]?.delta?.content) ?? "";
    else if (ev.type === "content_block_delta") text += (ev.delta as { text: string }).text;
  }
  return { text, raw };
}

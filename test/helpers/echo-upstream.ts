/**
 * Fake providers that speak the real wire formats of Ollama, OpenAI and
 * Anthropic. They record every byte they receive and answer by echoing the last
 * user message, so the reply contains the placeholders the gateway sent. When
 * streaming, they cut the echo into 3-character pieces, so most placeholders
 * arrive split over two or more chunks.
 */
import type { ServerResponse } from "node:http";
import { json, startUpstream, writeSlowly, type Recorded, type Upstream } from "./upstream.ts";

export type WireType = "ollama" | "openai" | "anthropic";

function lastUserText(body: string): string {
  const parsed = JSON.parse(body) as { messages: { role: string; content: string }[] };
  return [...parsed.messages].reverse().find((m) => m.role === "user")?.content ?? "";
}

export function pieces(text: string, size = 3): string[] {
  const out: string[] = [];
  for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size));
  return out;
}

export function echoText(body: string): string {
  return `Ontvangen: ${lastUserText(body)}`;
}

export function startEchoUpstream(type: WireType): Promise<Upstream> {
  return startUpstream((req: Recorded, res: ServerResponse) => {
    const body = JSON.parse(req.body) as { stream?: boolean };
    const text = echoText(req.body);
    if (type === "ollama") {
      if (!body.stream) return json(res, 200, { message: { role: "assistant", content: text }, done: true, done_reason: "stop", prompt_eval_count: 40, eval_count: 30 });
      const lines = pieces(text).map((p) => JSON.stringify({ message: { role: "assistant", content: p }, done: false }) + "\n");
      lines.push(JSON.stringify({ message: { content: "" }, done: true, done_reason: "stop", prompt_eval_count: 40, eval_count: 30 }) + "\n");
      return writeSlowly(res, "application/x-ndjson", lines, 0);
    }
    if (type === "openai") {
      if (!body.stream) {
        return json(res, 200, { id: "x", object: "chat.completion", choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: "stop" }], usage: { prompt_tokens: 40, completion_tokens: 30, total_tokens: 70 } });
      }
      const chunks = pieces(text).map((p) => `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: p }, finish_reason: null }] })}\n\n`);
      chunks.push(`data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }] })}\n\n`);
      chunks.push(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 40, completion_tokens: 30, total_tokens: 70 } })}\n\n`, "data: [DONE]\n\n");
      return writeSlowly(res, "text/event-stream", chunks, 0);
    }
    if (!body.stream) {
      return json(res, 200, { id: "msg_x", type: "message", role: "assistant", content: [{ type: "text", text }], stop_reason: "end_turn", usage: { input_tokens: 40, output_tokens: 30 } });
    }
    const ev = (t: string, d: Record<string, unknown>) => `event: ${t}\ndata: ${JSON.stringify({ type: t, ...d })}\n\n`;
    const events = [
      ev("message_start", { message: { id: "msg_x", usage: { input_tokens: 40, output_tokens: 1 } } }),
      ev("content_block_start", { index: 0, content_block: { type: "text", text: "" } }),
      ...pieces(text).map((p) => ev("content_block_delta", { index: 0, delta: { type: "text_delta", text: p } })),
      ev("content_block_stop", { index: 0 }),
      ev("message_delta", { delta: { stop_reason: "end_turn" }, usage: { output_tokens: 30 } }),
      ev("message_stop", {}),
    ];
    return writeSlowly(res, "text/event-stream", events, 0);
  });
}

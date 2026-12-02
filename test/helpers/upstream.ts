/**
 * A tiny fake provider server for tests. It records every request exactly as it
 * arrived on the wire (method, path, headers, raw body), so tests can assert on
 * what a provider would really have received.
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export interface Recorded {
  method: string;
  path: string;
  headers: IncomingMessage["headers"];
  body: string;
}

export type Handler = (req: Recorded, res: ServerResponse) => void | Promise<void>;

export interface Upstream {
  url: string;
  requests: Recorded[];
  close(): Promise<void>;
}

export async function startUpstream(handler: Handler): Promise<Upstream> {
  const requests: Recorded[] = [];
  const server = createServer((req, res) => {
    const parts: Buffer[] = [];
    req.on("data", (c: Buffer) => parts.push(c));
    req.on("end", () => {
      const rec = { method: req.method ?? "", path: req.url ?? "", headers: req.headers, body: Buffer.concat(parts).toString("utf8") };
      requests.push(rec);
      void Promise.resolve(handler(rec, res)).catch(() => res.destroy());
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

export function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

/** Write pieces with a small pause in between, like a real streaming server. */
export async function writeSlowly(res: ServerResponse, contentType: string, pieces: string[], delayMs = 2): Promise<void> {
  res.writeHead(200, { "content-type": contentType });
  for (const p of pieces) {
    res.write(p);
    await new Promise((r) => setTimeout(r, delayMs));
  }
  res.end();
}

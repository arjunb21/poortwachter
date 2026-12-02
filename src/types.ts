/**
 * The gateway's own, provider-neutral shape of a chat request and reply.
 *
 * Incoming OpenAI- and Anthropic-format requests are parsed into this shape, and
 * every provider builds its outgoing request from it. Fields the gateway does not
 * understand are therefore never forwarded: only what is listed here can reach a
 * provider, and all of it passes through the redactor first.
 */
export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ChatRequest {
  /** The model name the app asked for; resolved to provider routes by the router. */
  model: string;
  messages: ChatMessage[];
  maxTokens?: number;
  temperature?: number;
  topP?: number;
  stop?: string[];
  stream: boolean;
}

export type FinishReason = "stop" | "length" | "error";

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  /** True when the provider reported no usage and the gateway estimated it. */
  estimated: boolean;
}

export interface ChatResult {
  text: string;
  finishReason: FinishReason;
  usage: Usage;
}

export type StreamEvent = { type: "text"; text: string } | { type: "done"; finishReason: FinishReason; usage: Usage };

import type { ChatRequest, ChatResult, StreamEvent } from "../types.ts";

export interface ProviderCall {
  /** The provider's own model name, e.g. "gemma4:e2b". */
  model: string;
  /** Already redacted: contains placeholders, never real personal data. */
  request: ChatRequest;
  signal: AbortSignal;
}

export interface Provider {
  readonly name: string;
  complete(call: ProviderCall): Promise<ChatResult>;
  stream(call: ProviderCall): AsyncIterable<StreamEvent>;
}

/**
 * A provider could not give an answer. `retryable` means "another provider might":
 * the router then fails over to the next route. Requests the provider rejected as
 * invalid (400, 413, 422) are not retried, because every provider would reject them.
 *
 * The message is always a fixed text from this gateway. Bodies of provider error
 * responses are never copied into it, because they can quote the request.
 */
export class ProviderError extends Error {
  override name = "ProviderError";
  readonly retryable: boolean;
  readonly status: number | undefined;

  constructor(message: string, options: { retryable: boolean; status?: number }) {
    super(message);
    this.retryable = options.retryable;
    this.status = options.status;
  }

  static fromStatus(provider: string, status: number): ProviderError {
    const clientError = status === 400 || status === 413 || status === 422;
    return new ProviderError(`${provider} answered with HTTP ${status}`, { retryable: !clientError, status });
  }
}

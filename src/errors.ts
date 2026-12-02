/**
 * Every error a client can see. Messages are fixed strings written here: they
 * never include anything taken from the request or from a provider's reply,
 * so an error can never echo personal data back or into a log.
 */
export type ErrorCode =
  | "invalid_request"
  | "unsupported_feature"
  | "invalid_api_key"
  | "model_not_found"
  | "budget_exceeded"
  | "rate_limited"
  | "request_too_large"
  | "provider_error"
  | "providers_unavailable"
  | "client_closed"
  | "internal_error";

export class GatewayError extends Error {
  override name = "GatewayError";
  readonly status: number;
  readonly code: ErrorCode;

  constructor(status: number, code: ErrorCode, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const badRequest = (message: string) => new GatewayError(400, "invalid_request", message);
export const unsupported = (message: string) => new GatewayError(400, "unsupported_feature", message);

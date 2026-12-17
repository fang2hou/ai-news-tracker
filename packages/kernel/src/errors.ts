import type { Json } from "./json.ts";

export type ErrorKind = "retryable" | "permanent" | "ambiguous";

// The kind decides what a handler does next: retry later, stop and record the failure, or stop
// without retrying because a side effect may already have happened.
export const ERROR_KINDS = {
  invalid_data: "permanent",
  invalid_config: "permanent",
  not_found: "permanent",
  secret_missing: "permanent",
  address_blocked: "permanent",
  response_too_large: "permanent",
  upstream_rejected: "permanent",
  unauthorized: "permanent",
  internal: "permanent",
  conflict: "retryable",
  timeout: "retryable",
  rate_limited: "retryable",
  upstream_unavailable: "retryable",
  invalid_response: "retryable",
  incomplete_response: "retryable",
  ai_paused: "retryable",
  outcome_unknown: "ambiguous",
} as const satisfies Record<string, ErrorKind>;

export type ErrorCode = keyof typeof ERROR_KINDS;

export interface AppErrorOptions {
  readonly cause?: unknown;
  readonly details?: Readonly<Record<string, Json>>;
}

export class AppError extends Error {
  override readonly name = "AppError";
  readonly code: ErrorCode;
  readonly kind: ErrorKind;
  readonly details: Readonly<Record<string, Json>> | undefined;

  constructor(code: ErrorCode, message: string, options: AppErrorOptions = {}) {
    super(message, "cause" in options ? { cause: options.cause } : undefined);
    this.code = code;
    this.kind = ERROR_KINDS[code];
    this.details = options.details;
  }
}

export function isAppError(value: unknown): value is AppError {
  return value instanceof AppError;
}

import { AppError, isAppError } from "@tracker/kernel";
import type { ErrorCode } from "@tracker/kernel";
import {
  AISDKError,
  APICallError,
  JSONParseError,
  LoadAPIKeyError,
  LoadSettingError,
  NoObjectGeneratedError,
  NoOutputGeneratedError,
  RetryError,
  TypeValidationError,
} from "ai";

function statusCode(status: number): ErrorCode {
  if (status === 401 || status === 403) return "unauthorized";
  if (status === 429) return "rate_limited";
  if (status === 408 || status === 504) return "timeout";
  if (status >= 500) return "upstream_unavailable";
  return "upstream_rejected";
}

function sdkCode(error: unknown): ErrorCode {
  // The SDK parses an answer cut by a length bound or a filter too, and its parse failure keeps
  // the finish reason: the answer was not whole rather than malformed.
  if (
    NoObjectGeneratedError.isInstance(error) &&
    error.finishReason !== undefined &&
    error.finishReason !== "stop"
  ) {
    return "incomplete_response";
  }
  if (
    NoObjectGeneratedError.isInstance(error) ||
    NoOutputGeneratedError.isInstance(error) ||
    TypeValidationError.isInstance(error) ||
    JSONParseError.isInstance(error)
  ) {
    return "invalid_response";
  }
  if (LoadAPIKeyError.isInstance(error) || LoadSettingError.isInstance(error)) {
    return "invalid_config";
  }
  const name =
    typeof error === "object" && error !== null && "name" in error ? error.name : undefined;
  if (name === "TimeoutError" || name === "AbortError") return "timeout";
  return AISDKError.isInstance(error) ? "invalid_response" : "internal";
}

// SDK errors carry the request body (the prompt), the response body and messages built from them,
// and a provider's error text can echo the key. None of that is kept: the result names only the
// target, the code and the HTTP status.
export function classify(error: unknown, target: string): AppError {
  if (isAppError(error)) return error;
  if (RetryError.isInstance(error)) return classify(error.lastError, target);
  if (APICallError.isInstance(error)) {
    const status = error.statusCode;
    if (status === undefined) {
      return new AppError("upstream_unavailable", `${target} sent no response`, {
        details: { target },
      });
    }
    return new AppError(statusCode(status), `${target} answered HTTP ${status}`, {
      details: { target, status },
    });
  }
  const code = sdkCode(error);
  const details =
    code === "incomplete_response" && NoObjectGeneratedError.isInstance(error)
      ? { target, finishReason: error.finishReason ?? null }
      : { target };
  return new AppError(code, `${target} failed: ${code}`, { details });
}

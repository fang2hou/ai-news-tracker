import { AppError, isAppError, parse } from "@tracker/kernel";
import type { z } from "zod";

// `parse` for configuration: the same message, as `invalid_config`.
export function configValue<T>(schema: z.ZodType<T>, value: unknown, what: string): T {
  try {
    return parse(schema, value, what);
  } catch (error) {
    if (!isAppError(error)) throw error;
    throw new AppError(
      "invalid_config",
      error.message,
      error.details === undefined ? {} : { details: error.details },
    );
  }
}

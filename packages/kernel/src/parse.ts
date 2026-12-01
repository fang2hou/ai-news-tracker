import type { z } from "zod";

import { AppError } from "./errors.ts";

const MAX_ISSUES = 5;

// The message names paths and schema messages only, never the rejected value: boundary input can
// hold secrets or large payloads.
export function parse<T>(schema: z.ZodType<T>, value: unknown, what: string): T {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const issues = result.error.issues.map((issue) => ({
    path: issue.path.map(String).join("."),
    message: issue.message,
  }));
  const shown = issues
    .slice(0, MAX_ISSUES)
    .map((issue) => (issue.path === "" ? issue.message : `${issue.path}: ${issue.message}`));
  const more = issues.length > MAX_ISSUES ? ` (and ${issues.length - MAX_ISSUES} more)` : "";
  throw new AppError("invalid_data", `Invalid ${what}: ${shown.join("; ")}${more}`, {
    details: { issues },
  });
}

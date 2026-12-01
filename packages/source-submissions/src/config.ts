import { profileSchema } from "@tracker/editorial";
import { AppError, isAppError, parse } from "@tracker/kernel";
import { z } from "zod";

// The name a secret has on the platform. Its value never appears in a configuration.
const secretName = z
  .string()
  .max(100)
  .regex(/^[A-Z][A-Z0-9_]*$/u);

const configSchema = z.strictObject({
  // Who may submit. A passphrase deployment's form asks for the passphrase held in
  // `passphraseSecret`, and its MCP endpoint, which is there only with `mcpTokenSecret`, asks for
  // the bearer token held in that secret. An identity deployment takes submissions, on the form
  // and over MCP, only from requests the platform identified.
  access: z.union([
    z.literal("identity"),
    z.strictObject({ passphraseSecret: secretName, mcpTokenSecret: secretName.exactOptional() }),
  ]),
  // The importance a submission needs to be published and sent: the predecessor's
  // `push.submission.gate_min_importance`.
  minImportance: z.int().min(1).max(5).default(3),
  // How many submissions the page and the tools remember, newest first.
  recentLimit: z.int().min(1).max(200).default(50),
  read: z
    .strictObject({
      // Characters of the page one reading sends: the predecessor's gate excerpt.
      evidenceChars: z.int().min(1000).max(100_000).default(12_000),
      pageBytes: z
        .int()
        .positive()
        .max(8 * 1024 * 1024)
        .default(1024 * 1024),
      pageTimeoutMs: z.int().positive().max(60_000).default(10_000),
    })
    .prefault({}),
  profile: profileSchema.prefault({}),
});

export type SubmissionsOptions = z.input<typeof configSchema>;
export type SubmissionsConfig = z.output<typeof configSchema>;

export function parseConfig(options: SubmissionsOptions): SubmissionsConfig {
  try {
    return parse(configSchema, options, "submissions source configuration");
  } catch (error) {
    if (!isAppError(error)) throw error;
    throw new AppError("invalid_config", error.message, {
      cause: error,
      ...(error.details === undefined ? {} : { details: error.details }),
    });
  }
}

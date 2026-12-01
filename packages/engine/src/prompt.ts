import { sha256Hex } from "@tracker/kernel";
import { z } from "zod";

/**
 * The version of a prompt: a hash of its system text and its response schema as JSON Schema.
 * Editing either, shared text included, changes the hash. Field order is part of it, because
 * it is part of what the model is asked for. Checks that JSON Schema cannot express (refine,
 * transform) do not change it.
 */
export function promptHash(system: string, schema: z.ZodType): Promise<string> {
  const shape = z.toJSONSchema(schema, { unrepresentable: "any" });
  return sha256Hex(JSON.stringify(["prompt", system, shape]));
}

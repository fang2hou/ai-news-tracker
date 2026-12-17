import { AppError } from "@tracker/kernel";
import type { z } from "zod";

import type { Usage } from "../records.ts";
import type { Llm } from "../source.ts";

type Role = "deep" | "fast";

export interface LlmRequestRecord {
  readonly role: Role;
  readonly system: string;
  readonly prompt: string;
  readonly schema: z.ZodType;
  readonly timeoutMs?: number;
  readonly target?: string;
}

type Scripted =
  | {
      readonly kind: "answer";
      readonly value: unknown;
      readonly model: string;
      readonly usage: Usage | null;
      readonly suspect: boolean;
    }
  | { readonly kind: "fail"; readonly error: AppError };

export interface ScriptedLlm extends Llm {
  // Every request received, in order, including the ones that failed.
  readonly requests: readonly LlmRequestRecord[];
  // Queues an answer for the next request with this role. The value goes through the request's
  // schema, as a real model answer would, and a mismatch fails with `invalid_response`.
  answer(
    role: Role,
    value: unknown,
    meta?: { readonly model?: string; readonly usage?: Usage | null; readonly suspect?: true },
  ): ScriptedLlm;
  // Queues a failure for the next request with this role.
  fail(role: Role, error: AppError): ScriptedLlm;
  // How many queued answers and failures are left for a role.
  remaining(role: Role): number;
}

/** A model client that plays back queued answers per role. A request with nothing queued fails. */
export function scriptedLlm(): ScriptedLlm {
  const queues: Record<Role, Scripted[]> = { deep: [], fast: [] };
  const requests: LlmRequestRecord[] = [];

  const llm: ScriptedLlm = {
    requests,
    async object(request) {
      requests.push({
        role: request.role,
        system: request.system,
        prompt: request.prompt,
        schema: request.schema,
        ...(request.timeoutMs === undefined ? {} : { timeoutMs: request.timeoutMs }),
        ...(request.target === undefined ? {} : { target: request.target }),
      });
      const next = queues[request.role].shift();
      if (next === undefined) {
        throw new AppError("internal", `No scripted answer is left for the ${request.role} role`);
      }
      if (next.kind === "fail") throw next.error;
      const parsed = request.schema.safeParse(next.value);
      if (!parsed.success) {
        throw new AppError("invalid_response", "The scripted answer does not match the schema", {
          cause: parsed.error,
        });
      }
      return {
        value: parsed.data,
        model: next.model,
        usage: next.usage,
        ...(next.suspect ? { suspect: true as const } : {}),
      };
    },
    answer(role, value, meta = {}) {
      queues[role].push({
        kind: "answer",
        value,
        model: meta.model ?? `scripted-${role}`,
        usage: meta.usage ?? null,
        suspect: meta.suspect === true,
      });
      return llm;
    },
    fail(role, error) {
      queues[role].push({ kind: "fail", error });
      return llm;
    },
    remaining: (role) => queues[role].length,
  };
  return llm;
}

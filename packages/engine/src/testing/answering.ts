import { AppError, parse } from "@tracker/kernel";

import type { Llm } from "../source.ts";

export interface AnsweredRequest {
  readonly role: "deep" | "fast";
  // The request's prompt, parsed as JSON.
  readonly prompt: unknown;
}

/**
 * A model that needs no network: `answer` returns the value for a request, or undefined when it
 * has none. The value goes through the request's schema, as a real model answer would. No answer,
 * a prompt that is not JSON, and a value the schema refuses all fail with `invalid_response`.
 */
export function answeringLlm(
  answer: (request: AnsweredRequest) => unknown,
  model = "offline/notes",
): Llm {
  return {
    async object(request) {
      let prompt: unknown;
      try {
        prompt = JSON.parse(request.prompt);
      } catch (error) {
        throw new AppError("invalid_response", "The offline model reads JSON prompts only", {
          cause: error,
        });
      }
      const value = answer({ role: request.role, prompt });
      if (value === undefined) {
        throw new AppError("invalid_response", "The offline model has no answer for this prompt");
      }
      try {
        return { value: parse(request.schema, value, "offline answer"), model, usage: null };
      } catch (error) {
        throw new AppError("invalid_response", "The offline answer does not fit the schema", {
          cause: error,
        });
      }
    },
  };
}

import { AppError } from "@tracker/kernel";

import type { Secrets } from "../ports.ts";

export function memorySecrets(values: Readonly<Record<string, string>> = {}): Secrets {
  const known = new Map(Object.entries(values));
  return {
    get(name) {
      const value = known.get(name);
      return value === undefined
        ? Promise.reject(new AppError("secret_missing", `No value for the secret ${name}`))
        : Promise.resolve(value);
    },
  };
}

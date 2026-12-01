import { AppError } from "@tracker/kernel";
import type { Platform, Secrets } from "@tracker/engine";

/**
 * Secrets read from Worker bindings by name. Only a non-empty string counts: an unset name, an
 * empty value, and a binding that is not text (a database, a queue) are all `secret_missing`.
 */
export function bindingSecrets(env: object): Secrets {
  return {
    get(name) {
      const value: unknown = Object.hasOwn(env, name) ? Reflect.get(env, name) : undefined;
      return typeof value === "string" && value !== ""
        ? Promise.resolve(value)
        : Promise.reject(new AppError("secret_missing", `No value for the secret ${name}`));
    },
  };
}

function flag(name: string, value: unknown): boolean {
  if (
    value === undefined ||
    value === false ||
    value === "" ||
    value === "false" ||
    value === "0"
  ) {
    return false;
  }
  if (value === true || value === "true" || value === "1") return true;
  throw new AppError("invalid_config", `${name} must be true or false`, { details: { name } });
}

/** The two runtime switches, from Worker variables. Unset means not paused. */
export function pausedFrom(vars: {
  readonly PAUSE_AI?: unknown;
  readonly PAUSE_NOTIFICATIONS?: unknown;
}): Platform["paused"] {
  return {
    ai: flag("PAUSE_AI", vars.PAUSE_AI),
    notifications: flag("PAUSE_NOTIFICATIONS", vars.PAUSE_NOTIFICATIONS),
  };
}

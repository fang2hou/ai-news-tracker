import type { LocaleId, LocalePack } from "../ports.ts";

/**
 * A locale pack with no copy: a label is its key, followed by its variables in key order, so a
 * test can assert which label was asked for and with what.
 */
export function testLocale(id: LocaleId = "en"): LocalePack {
  return {
    id,
    writingRules: `Write in the ${id} locale.`,
    label(key, vars) {
      if (vars === undefined) return key;
      const shown = Object.keys(vars)
        .toSorted()
        .map((name) => `${name}=${String(vars[name])}`);
      return `${key}(${shown.join(", ")})`;
    },
  };
}

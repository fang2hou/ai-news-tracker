import { AppError } from "@tracker/kernel";

export type LabelVars = Readonly<Record<string, string | number>>;

const PLACEHOLDER = /\{([A-Za-z][A-Za-z0-9]*)\}/gu;

export function placeholders(template: string): string[] {
  return [
    ...new Set([...template.matchAll(PLACEHOLDER)].map((match) => match[1] ?? "")),
  ].toSorted();
}

export function createLabel(
  messages: Readonly<Record<string, string>>,
): (key: string, vars?: LabelVars) => string {
  return (key, vars) => {
    const template = Object.hasOwn(messages, key) ? messages[key] : undefined;
    if (template === undefined) {
      throw new AppError("internal", `Unknown label key "${key}".`, { details: { key } });
    }
    return template.replace(PLACEHOLDER, (_match, name: string) => {
      const value = vars !== undefined && Object.hasOwn(vars, name) ? vars[name] : undefined;
      if (value === undefined) {
        throw new AppError("internal", `Label "${key}" needs a value for "${name}".`, {
          details: { key, variable: name },
        });
      }
      return String(value);
    });
  };
}

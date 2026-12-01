import type { LocaleId, LocalePack } from "@tracker/engine";

import { catalogs } from "./catalog.ts";
import type { MessageKey } from "./catalog.ts";
import { createLabel } from "./label.ts";
import type { LabelVars } from "./label.ts";

export interface Pack extends LocalePack {
  label(key: MessageKey, vars?: LabelVars): string;
}

export function pack(id: LocaleId): Pack {
  const messages = catalogs[id];
  return { id, writingRules: messages["writing.rules"], label: createLabel(messages) };
}

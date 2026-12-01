import type { WritingMessages } from "./messages.ts";

const rules = [
  "Use direct verbs and plain technical language. Name what changed and who it affects.",
  "Keep sentences short and make one point per sentence.",
  "Keep established identifiers, commands, product names, and version strings intact.",
];

export const writingEn = { "writing.rules": rules.join("\n") } satisfies WritingMessages;

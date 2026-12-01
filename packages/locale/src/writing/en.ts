import type { WritingMessages } from "./messages.ts";

const rules = [
  "Write every prose field in English, naturally, as a writer of that language would. Keep identifiers, commands, product names, version strings and URLs exactly as they appear in the source. Citation quotes are the exception: leave them in their original language, unchanged.",
  "Use direct verbs and plain technical language. Name what changed and who it affects.",
  "Keep sentences short and make one point per sentence.",
  "Keep established identifiers, commands, product names, and version strings intact.",
];

export const writingEn = { "writing.rules": rules.join("\n") } satisfies WritingMessages;

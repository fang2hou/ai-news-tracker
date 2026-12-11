import { genericParser } from "./generic.ts";
import { markdownParser } from "./markdown.ts";
import { openAiDesktopParser, openAiParser } from "./openai.ts";
import type { Parser } from "./release.ts";
import { rexParser } from "./rex.ts";

export const PARSER_NAMES = ["markdown", "openai", "openai-desktop", "generic", "rex"] as const;

export type ParserName = (typeof PARSER_NAMES)[number];

export const PARSERS: Readonly<Record<ParserName, Parser>> = {
  markdown: markdownParser,
  openai: openAiParser,
  "openai-desktop": openAiDesktopParser,
  generic: genericParser,
  rex: rexParser,
};

export type { Ordering, Parser, Release } from "./release.ts";

import { genericParser } from "./generic.ts";
import { markdownParser } from "./markdown.ts";
import { openAiParser } from "./openai.ts";
import type { Parser } from "./release.ts";

export const PARSER_NAMES = ["markdown", "openai", "generic"] as const;

export type ParserName = (typeof PARSER_NAMES)[number];

export const PARSERS: Readonly<Record<ParserName, Parser>> = {
  markdown: markdownParser,
  openai: openAiParser,
  generic: genericParser,
};

export type { Ordering, Parser, Release } from "./release.ts";

import { genericParser } from "./generic.ts";
import { markdownParser } from "./markdown.ts";
import { openAiParser } from "./openai.ts";
import type { Parser } from "./release.ts";
import { rexParser } from "./rex.ts";

export const PARSER_NAMES = ["markdown", "openai", "generic", "rex"] as const;

export type ParserName = (typeof PARSER_NAMES)[number];

export const PARSERS: Readonly<Record<ParserName, Parser>> = {
  markdown: markdownParser,
  openai: openAiParser,
  generic: genericParser,
  rex: rexParser,
};

export type { Ordering, Parser, Release } from "./release.ts";

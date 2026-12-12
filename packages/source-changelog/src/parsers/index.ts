import { cursorParser } from "./cursor.ts";
import { genericParser } from "./generic.ts";
import { markdownParser } from "./markdown.ts";
import { openAiDesktopParser, openAiParser } from "./openai.ts";
import type { Parser } from "./release.ts";
import { rexIosParser, rexParser } from "./rex.ts";

export const PARSER_NAMES = [
  "markdown",
  "openai",
  "openai-desktop",
  "generic",
  "rex",
  "rex-ios",
  "cursor",
] as const;

export type ParserName = (typeof PARSER_NAMES)[number];

export const PARSERS: Readonly<Record<ParserName, Parser>> = {
  markdown: markdownParser,
  openai: openAiParser,
  "openai-desktop": openAiDesktopParser,
  generic: genericParser,
  rex: rexParser,
  "rex-ios": rexIosParser,
  cursor: cursorParser,
};

export type { Ordering, Parser, Release } from "./release.ts";

import { AppError } from "@tracker/kernel";

import { decodeEntities, htmlToMarkdown } from "./html.ts";
import type { Parser, Release } from "./release.ts";

const LIST_TAG = /<!--[\s\S]*?-->|<li\b((?:[^>"']|"[^"]*"|'[^']*')*)>|<\/li\s*>/gu;
const ATTRIBUTE = /([^\s=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s=]+)))?/gu;
const TIME = /<time\b[^>]*\sdatetime="(\d{4}-\d{2}-\d{2}T[\d:.]+Z)"[^>]*>/u;
const TITLE = /<h2\b[^>]*>\s*<a\b[^>]*>([^<]+)<\/a>/u;
const NOTES = /<div\b[^>]*\sclass="devlog-prose notes(?:\s[^"]*)?"[^>]*>([\s\S]*?)<\/article\s*>/u;
const PLATFORM = /^(mac|ios|windows|server)-/u;
const VERSION = /^[a-z]+-(\d+\.\d+\.\d+(?:-[\w.]+)?)$/u;

function attribute(attributes: string, name: string): string {
  for (const [, key, double, single, bare] of attributes.matchAll(ATTRIBUTE)) {
    if (key === name) return double ?? single ?? bare ?? "";
  }
  return "";
}

function incomplete(marker: string): AppError {
  return new AppError("invalid_response", "A Rex changelog entry is incomplete", {
    details: { marker },
  });
}

// Release discovery is independent of its anchor, and nested note bullets cannot close it.
function* releaseItems(html: string): Generator<{ marker: string; body: string }> {
  let current: { marker: string; start: number; depth: number } | null = null;
  for (const tag of html.matchAll(LIST_TAG)) {
    if (tag[0].startsWith("<!--")) continue;
    const attributes = tag[1];
    if (attributes !== undefined) {
      const isRelease = attribute(attributes, "class").split(/\s+/u).includes("release");
      if (isRelease) {
        if (current !== null) throw incomplete(current.marker);
        current = {
          marker: attribute(attributes, "id"),
          start: tag.index + tag[0].length,
          depth: 1,
        };
      } else if (current !== null) current.depth++;
    } else if (current !== null && --current.depth === 0) {
      yield { marker: current.marker, body: html.slice(current.start, tag.index) };
      current = null;
    }
  }
  if (current !== null) throw incomplete(current.marker);
}

// The page mixes the Mac, iOS, Windows and Server builds of one product, so each watch keeps one
// platform's releases and skips the others without reading them.
function platformParser(platform: "mac" | "ios", stableOnly: boolean): Parser {
  return {
    ordering: "date",
    parse(html) {
      const releases: Release[] = [];
      for (const { marker, body } of releaseItems(html)) {
        const other = PLATFORM.exec(marker)?.[1];
        if (other !== undefined && other !== platform) continue;
        const match = VERSION.exec(marker);
        if (match === null || other !== platform) throw incomplete(marker);
        if (stableOnly && match[1]?.includes("-") !== false) continue;
        const date = TIME.exec(body)?.[1];
        const publishedAt = date === undefined ? NaN : Date.parse(date);
        const label = decodeEntities(TITLE.exec(body)?.[1] ?? "").trim();
        const notes = htmlToMarkdown(NOTES.exec(body)?.[1] ?? "");
        const version = match[1];
        if (
          !Number.isFinite(publishedAt) ||
          label === "" ||
          notes === "" ||
          version === undefined
        ) {
          throw incomplete(marker);
        }
        releases.push({ marker, publishedAt, label, surface: null, version, notes });
      }
      return releases;
    },
  };
}

/** The official Rex changelog's macOS releases, keyed by their version anchors. */
export const rexParser: Parser = platformParser("mac", false);

/**
 * The same changelog's stable iOS releases. Every build with a suffix (`-preview.<build>`, and
 * the `-<build>` of the 0.1.0 betas) is a prerelease and is skipped unread.
 */
export const rexIosParser: Parser = platformParser("ios", true);

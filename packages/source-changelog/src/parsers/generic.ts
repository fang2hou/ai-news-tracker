import { htmlToMarkdown } from "./html.ts";
import { ANY_HEADING_LINE, markdownReleases } from "./markdown.ts";
import type { Parser, Release } from "./release.ts";

// Text flattened from HTML runs a release's date, name and version together on one line.
const DATED_RELEASE = /(\d{4}-\d{2}-\d{2})[ \t]+([A-Z][\w .&+-]*?[ \t]\d+\.\d+(?:\.\d+)?)/gu;
const LOOKS_LIKE_HTML = /^\s*(?:<!doctype html|<html\b|<body\b|<main\b|<div\b)/iu;

function datedReleases(text: string): Release[] {
  const matches = [...text.matchAll(DATED_RELEASE)];
  return matches.map((match, index) => {
    const label = (match[2] ?? "").trim();
    const publishedAt = Date.parse(`${match[1]}T00:00:00Z`);
    return {
      marker: label,
      label,
      surface: null,
      version: /(\d+\.\d+(?:\.\d+)?)$/u.exec(label)?.[1] ?? null,
      publishedAt: Number.isFinite(publishedAt) ? publishedAt : null,
      notes: text.slice(match.index, matches[index + 1]?.index).trim(),
    };
  });
}

/**
 * Any other changelog: releases are headings or bold lines of any level that start with a
 * version, or failing that, "2026-11-30 Product 1.2.3" lines. HTML is read as Markdown first.
 * Releases are ordered by position, newest first.
 */
export const genericParser: Parser = {
  ordering: "position",
  parse(raw) {
    const text = LOOKS_LIKE_HTML.test(raw) ? htmlToMarkdown(raw) : raw;
    const markdown = markdownReleases(text, ANY_HEADING_LINE);
    if (markdown.length > 1) return markdown;
    const dated = datedReleases(text);
    return dated.length > 0 ? dated : markdown;
  },
};

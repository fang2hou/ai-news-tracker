// What a fetched HTML page is before any of its text is used: a wall in front of the page, an
// application shell with nothing to read yet, or prose. Raw markup is inspected first, because
// `pageText` drops the scripts, forms and frames that mark a wall.

import { htmlToText, pageText } from "./page-text.ts";
import type { PageText } from "./page-text.ts";

export type PageWall = "challenge" | "captcha" | "login" | "paywall";

export type HtmlPage =
  | { readonly kind: "prose"; readonly page: PageText; readonly from: "document" | "noscript" }
  | { readonly kind: "gated"; readonly wall: PageWall }
  | { readonly kind: "shell" }
  | { readonly kind: "empty" };

// Below this much text a page with a wall's marks is the wall itself, not an article that
// happens to embed a widget.
const INTERSTITIAL_CHARS = 1000;
// Below this much text a page with an application's marks has not rendered its content.
const SUBSTANTIVE_CHARS = 200;

// Marks only a challenge or block page carries: Cloudflare's challenge options and form (not the
// `jsd` detection script it injects into ordinary pages), DataDome, PerimeterX, Akamai's and AWS
// WAF's challenge scripts, and Imperva's incident frame.
const CHALLENGE_MARKS = [
  /window\._cf_chl_opt\b/u,
  /\bid=["']?challenge-(?:form|stage|running|error-text|body-text)\b/iu,
  /\/cdn-cgi\/challenge-platform\/[^"'\s]*orchestrate\//iu,
  /\bcaptcha-delivery\.com\//iu,
  /\bid=["']?px-captcha\b/iu,
  /\/_Incapsula_Resource\b/u,
  /\bsec-if-cpt-container\b/iu,
  /\bAwsWafIntegration\b|\bawswaf\.com\//u,
];
// A verification widget, which an ordinary page may also embed in a comment or sign-up form.
// Only the widget's element counts: the scripts alone load invisible scoring on many ordinary
// pages.
const CAPTCHA_WIDGET = /\bclass=["'][^"']*\b(?:g-recaptcha|h-captcha|cf-turnstile|frc-captcha)\b/iu;
const BLOCKING_TITLE =
  /^(?:just a moment|attention required|one more step|please wait|security check|access denied|access to this page has been denied|are you a robot|are you human|pardon our interruption|checking (?:your|if the site connection is) [^]*|verify(?:ing)? (?:that )?you are (?:a )?human|human verification|bot verification|request blocked|captcha|you have been blocked|ddos-guard|ddos protection by [^]*)(?:[.!…\s]*(?:[|:–-][^]*)?)?$/iu;
const LOGIN_TITLE =
  /^(?:sign[ -]?in|log[ -]?in|login|sign[ -]?up|create (?:an |your )?account)\b|\b(?:sign|log) in to continue\b/iu;
const PASSWORD_FIELD = /<input\b[^>]*\btype=["']?password\b/iu;
const PAYWALL_TITLE = /^(?:subscribe to (?:continue|read)|subscription required)\b/iu;
const NOT_FREE = /["']isAccessibleForFree["']\s*:\s*(?:false|["']false["'])/iu;

// An element applications mount into, empty as served.
const EMPTY_ROOT =
  /<(?:div|section|main)\b[^>]*\bid=["']?(?:root|app|__next|__nuxt|___gatsby|svelte|main|application|app-root|ember-app)["']?[^>]*>\s*<\/(?:div|section|main)>|<app-root\b[^>]*>\s*<\/app-root>/iu;
const BOOTSTRAP = /<script\b[^>]*\b(?:src=|type=["']?module\b)/iu;
const JS_PLACEHOLDER = new RegExp(
  String.raw`(?:you need to |please )?(?:enable|turn on) javascript(?: (?:and cookies )?to (?:run this app|continue|view this (?:page|site)|use this (?:site|app)))?\.?|javascript is (?:required|disabled|not enabled)[^.\n]*\.?|this (?:site|page|app) requires javascript[^.\n]*\.?`,
  "iu",
);

const NOSCRIPT = /<noscript\b[^>]*>([\s\S]*?)<\/noscript\s*>/giu;
const NOSCRIPT_CONTENT = /<(article|main)\b[^>]*>|<(div|section)\b[^>]*\brole=["']?main\b[^>]*>/iu;

function titleOf(html: string): string {
  const raw = /<title(?:\s[^>]*)?>([\s\S]*?)<\/title>/iu.exec(html)?.[1];
  return raw === undefined ? "" : htmlToText(raw).replace(/\s+/gu, " ").trim();
}

function wallOf(html: string, title: string, text: string): PageWall | null {
  const blockingTitle = BLOCKING_TITLE.test(title);
  const interstitial = text.length < INTERSTITIAL_CHARS;
  if (CHALLENGE_MARKS.some((mark) => mark.test(html)) && (blockingTitle || interstitial)) {
    return "challenge";
  }
  if (CAPTCHA_WIDGET.test(html) && (blockingTitle || text.length < SUBSTANTIVE_CHARS))
    return "captcha";
  if (blockingTitle && interstitial) return "challenge";
  if (PASSWORD_FIELD.test(html) && LOGIN_TITLE.test(title) && interstitial) return "login";
  if ((PAYWALL_TITLE.test(title) || NOT_FREE.test(html)) && interstitial) return "paywall";
  return null;
}

const JS_PLACEHOLDERS = new RegExp(JS_PLACEHOLDER.source, "giu");

function withoutPlaceholders(text: string): string {
  return text.replace(JS_PLACEHOLDERS, "").replace(/\s+/gu, " ").trim();
}

function substantive(text: string): boolean {
  return withoutPlaceholders(text).length >= SUBSTANTIVE_CHARS;
}

// The element `open` starts, up to its last matching close inside `html`: enough for an
// `article` or `main` inside one `noscript`, which holds no nested `noscript`.
function element(html: string, open: RegExpExecArray): string {
  const name = (open[1] ?? open[2] ?? "").toLowerCase();
  const start = open.index + open[0].length;
  const close = html.toLowerCase().lastIndexOf(`</${name}`);
  return close > start ? html.slice(start, close) : html.slice(start);
}

// The readable piece a closed `noscript` block carries for clients without scripts, as
// Discourse serves its topics. Only an `article` or a `main` landmark counts, never a warning.
function noscriptPiece(html: string): string | null {
  for (const block of html.matchAll(NOSCRIPT)) {
    const inner = block[1] ?? "";
    const open = NOSCRIPT_CONTENT.exec(inner);
    if (open === null) continue;
    const text = htmlToText(element(inner, open));
    if (substantive(text)) return text;
  }
  return null;
}

/**
 * Classifies a complete HTML page. A wall is recognized by its structure, a challenge script, a
 * verification widget, a password form or a paywall flag, paired with a blocking title or
 * little else to read; a page that merely mentions a CAPTCHA, or embeds one beside an article,
 * is prose. Prose is the page's own text, however short, unless the page is an application
 * shell with no substantive text: an empty mount point with a bootstrap script, or nothing but a
 * JavaScript-only placeholder. Text inside an `article` or `main` outside `noscript` is always
 * prose. When the page has no prose, the article or main landmark of a closed `noscript` block
 * is read instead.
 */
export function classifyHtml(html: string): HtmlPage {
  // Without its `noscript` blocks, so that only the fallback below ever reads one.
  const scripted = html.replace(NOSCRIPT, "");
  const page = pageText(scripted);
  const wall = wallOf(html, titleOf(html), page.text);
  if (wall !== null) return { kind: "gated", wall };
  const landmark = /<(?:article|main)\b/iu.test(scripted);
  const shell =
    !substantive(page.text) &&
    !(landmark && page.text !== "") &&
    ((EMPTY_ROOT.test(html) && BOOTSTRAP.test(html)) ||
      (JS_PLACEHOLDER.test(html) && withoutPlaceholders(page.text) === ""));
  if (page.text !== "" && !shell) return { kind: "prose", page, from: "document" };
  const fallback = noscriptPiece(html);
  if (fallback !== null) {
    return { kind: "prose", page: { title: page.title, text: fallback }, from: "noscript" };
  }
  return shell ? { kind: "shell" } : { kind: "empty" };
}

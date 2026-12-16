// What a fetched HTML page is before any of its text is used: a wall in front of the page, an
// application shell with nothing to read yet, or prose. Raw markup is inspected first, because
// `pageText` drops the scripts, forms and frames that mark a wall.

import {
  RAW_TEXT,
  decodeEntities,
  htmlToText,
  pageText,
  rawTextEnd,
  visibleHtmlPrefix,
} from "./page-text.ts";
import type { MarkupSyntax, PageText } from "./page-text.ts";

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
// A prompt a wall shows in its own words, wherever it sits on the page, the form included.
const LOGIN_MESSAGE =
  /\b(?:sign|log) in to (?:continue|keep reading|read|view|access|see)\b|\byou (?:must|need to) (?:be )?(?:sign(?:ed)? in|log(?:ged)? in)\b|\bplease (?:sign|log) in\b/iu;
const PAYWALL_TITLE = /^(?:subscribe to (?:continue|read)|subscription required)\b/iu;
const PAYWALL_MESSAGE =
  /\bsubscribe to (?:continue|keep) reading\b|\b(?:this|the) (?:article|story|content|post) is (?:for|available to|only available to) (?:paid )?(?:subscribers|members)(?: only)?\b/iu;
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

// Everything a visitor could see, forms included, as one line: where a wall's own prompt is.
function visibleText(html: string, syntax: MarkupSyntax): string {
  return decodeEntities(
    without(html, (name) => RAW_TEXT.has(name) || name === "template", true, syntax).replace(
      /<[^>]*>/gu,
      " ",
    ),
  )
    .replace(/\s+/gu, " ")
    .trim();
}

interface Shape {
  readonly title: string;
  // The page's readable text, as `pageText` reads it.
  readonly text: string;
  // The markup outside headers, footers, navigation, asides and hidden forms.
  readonly content: string;
  // Whether an `article` there has any text of its own, outside its forms.
  readonly article: boolean;
}

function wallOf(html: string, shape: Shape, syntax: MarkupSyntax): PageWall | null {
  const { title, text, content, article } = shape;
  const blockingTitle = BLOCKING_TITLE.test(title);
  const interstitial = text.length < INTERSTITIAL_CHARS;
  if (CHALLENGE_MARKS.some((mark) => mark.test(html)) && (blockingTitle || interstitial)) {
    return "challenge";
  }
  // A widget in a footer, an aside or beside an article is a comment or newsletter form, however
  // short the piece; a sentence of instructions beside it is not an article.
  if (
    CAPTCHA_WIDGET.test(blockingTitle ? html : content) &&
    (blockingTitle || (!article && !substantive(text)))
  ) {
    return "captcha";
  }
  if (blockingTitle && interstitial) return "challenge";
  const loginTitle = LOGIN_TITLE.test(title);
  if (
    interstitial &&
    PASSWORD_FIELD.test(loginTitle ? html : content) &&
    (loginTitle || !article)
  ) {
    return "login";
  }
  if (
    interstitial &&
    (PAYWALL_TITLE.test(title) ||
      NOT_FREE.test(html) ||
      (PAYWALL_MESSAGE.test(visibleText(content, syntax)) && !article))
  ) {
    return "paywall";
  }
  return null;
}

const JS_PLACEHOLDERS = new RegExp(JS_PLACEHOLDER.source, "giu");

function withoutPlaceholders(text: string): string {
  return text.replace(JS_PLACEHOLDERS, "").replace(/\s+/gu, " ").trim();
}

function substantive(text: string): boolean {
  return withoutPlaceholders(text).length >= SUBSTANTIVE_CHARS;
}

const MIN_SENTENCE_WORDS = 5;
const MIN_SENTENCE_CJK = 10;
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu;
// A sentence ends at a full stop followed by a space or the end, so `v2.4.1` ends none.
const SENTENCE = /[^.!?。！？]*(?:[.!?](?=\s|$)|[。！？])/gu;

// Whether short text reads as prose: at least one finished sentence of some length, which a
// breadcrumb, a menu or a JavaScript or sign-in prompt is not.
function prose(text: string): boolean {
  const kept = withoutPlaceholders(text.replace(new RegExp(LOGIN_MESSAGE.source, "giu"), ""));
  if (kept.length >= SUBSTANTIVE_CHARS) return true;
  return Array.from(kept.matchAll(SENTENCE), (match) => match[0].trim()).some(
    (sentence) =>
      sentence.split(/\s+/u).length >= MIN_SENTENCE_WORDS ||
      (sentence.match(CJK)?.length ?? 0) >= MIN_SENTENCE_CJK,
  );
}

const TAG = /<!--|<(\/?)([a-z][\w:-]*)\b[^>]*>/giu;

/**
 * `html` without every element `drop` picks, nested ones included, in one pass from left to
 * right: depth is counted per name, a comment, script or style is skipped whole (nothing in it
 * is markup), and comments are dropped when `comments` is set. An unclosed element drops the
 * rest.
 */
function without(
  html: string,
  drop: (name: string, open: string) => boolean,
  comments = false,
  syntax: MarkupSyntax = "html",
): string {
  let out = "";
  let kept = 0;
  let name = "";
  let depth = 0;
  const tags = new RegExp(TAG.source, "giu");
  for (let tag = tags.exec(html); tag !== null; tag = tags.exec(html)) {
    const comment = tag[0] === "<!--";
    const closing = tag[1] === "/";
    const tagName = (tag[2] ?? "").toLowerCase();
    const selfClosing = tag[0].endsWith("/>");
    const opaque =
      comment || (!closing && RAW_TEXT.has(tagName) && !(syntax === "xhtml" && selfClosing));
    const dropped =
      depth === 0 && (comment ? comments : !closing && !selfClosing && drop(tagName, tag[0]));
    if (dropped) out += html.slice(kept, tag.index);
    if (opaque) {
      const end = rawTextEnd(html, comment ? null : tagName, tags.lastIndex);
      if (end === -1) return dropped || depth > 0 ? out : out + html.slice(kept);
      tags.lastIndex = end;
      if (dropped) kept = end;
      continue;
    }
    if (dropped) {
      name = tagName;
      depth = 1;
    } else if (depth > 0 && tagName === name && !selfClosing) {
      depth += closing ? -1 : 1;
      if (depth === 0) kept = tags.lastIndex;
    }
  }
  return depth === 0 ? out + html.slice(kept) : out;
}

// The inner markup of each outermost `name` element, by nesting depth, so that text between two
// elements is never taken for the inside of one.
function innerOf(html: string, name: string): string[] {
  const inners: string[] = [];
  let depth = 0;
  let start = 0;
  const tags = new RegExp(TAG.source, "giu");
  for (let tag = tags.exec(html); tag !== null; tag = tags.exec(html)) {
    if ((tag[2] ?? "").toLowerCase() !== name || tag[0].endsWith("/>")) continue;
    if (tag[1] !== "/") {
      if (depth === 0) start = tags.lastIndex;
      depth += 1;
    } else if (depth > 0) {
      depth -= 1;
      if (depth === 0) inners.push(html.slice(start, tag.index));
    }
  }
  if (depth > 0) inners.push(html.slice(start));
  return inners;
}

// Elements whose text is never markup a reader sees.
const INERT = new Set(["script", "style", "template"]);
const CHROME = new Set(["header", "footer", "nav", "aside"]);
const HIDDEN_FORM = /\shidden\b|display\s*:\s*none/iu;
const NOSCRIPT_HIDDEN = new Set(["form", "script", "style", "template"]);

// The element `open` starts, up to its last matching close inside `html`: enough for an
// `article` or `main` inside one `noscript`, which holds no nested `noscript`.
function element(html: string, open: RegExpExecArray): string {
  const name = (open[1] ?? open[2] ?? "").toLowerCase();
  const start = open.index + open[0].length;
  const close = html.toLowerCase().lastIndexOf(`</${name}`);
  return close > start ? html.slice(start, close) : html.slice(start);
}

// The readable piece a closed `noscript` block carries for clients without scripts, as
// Discourse serves its topics. Only an `article` or a `main` landmark counts, never a warning,
// and never one inside a form, a script, a style or a template.
function noscriptPiece(html: string): string | null {
  for (const block of html.matchAll(NOSCRIPT)) {
    const inner = without(block[1] ?? "", (name) => NOSCRIPT_HIDDEN.has(name));
    const open = NOSCRIPT_CONTENT.exec(inner);
    if (open === null) continue;
    const text = htmlToText(element(inner, open));
    if (substantive(text)) return text;
  }
  return null;
}

function inspectWall(
  html: string,
  scripted: string,
  page: PageText,
  prefix?: { readonly markup: string; readonly syntax: MarkupSyntax },
): PageWall | null {
  const syntax = prefix?.syntax ?? "html";
  const content = without(
    scripted,
    (name, open) => CHROME.has(name) || (name === "form" && HIDDEN_FORM.test(open)),
    false,
    syntax,
  );
  const shape: Shape = {
    title: titleOf(html),
    text: page.text,
    content,
    article: innerOf(
      without(prefix?.markup ?? content, (name) => INERT.has(name), true, syntax),
      "article",
    ).some((inner) => htmlToText(inner) !== ""),
  };
  return wallOf(html, shape, syntax);
}

/**
 * Classifies a complete HTML page. A wall is recognized by its structure, a challenge script, a
 * verification widget, a password form or a paywall flag, paired with a blocking title or
 * little else to read; a widget or a sign-in form in a footer, an aside or beside a non-empty
 * `article` is not a wall. Prose is the page's own text, however short, unless the page is an
 * application shell with no substantive text: an empty mount point with a bootstrap script, or
 * nothing but a JavaScript-only placeholder. A finished sentence inside an `article` or `main`
 * outside `noscript` is always prose; a breadcrumb or a placeholder there is not. When the page
 * has no prose, the article or main landmark of a closed `noscript` block is read instead.
 */
export function classifyHtml(html: string): HtmlPage {
  // Without its `noscript` blocks, so that only the fallback below ever reads one.
  const scripted = html.replace(NOSCRIPT, "");
  const page = pageText(scripted);
  const wall = inspectWall(html, scripted, page);
  if (wall !== null) return { kind: "gated", wall };
  // `pageText` reads the first `article` or `main` when there is one, so this is its prose.
  const landmark = /<(?:article|main)\b/iu.test(scripted) && prose(page.text);
  const shell =
    !substantive(page.text) &&
    !landmark &&
    ((EMPTY_ROOT.test(html) && BOOTSTRAP.test(html)) ||
      (JS_PLACEHOLDER.test(html) && withoutPlaceholders(page.text) === ""));
  if (page.text !== "" && !shell) return { kind: "prose", page, from: "document" };
  const fallback = noscriptPiece(html);
  if (fallback !== null) {
    return { kind: "prose", page: { title: page.title, text: fallback }, from: "noscript" };
  }
  return shell ? { kind: "shell" } : { kind: "empty" };
}

export function classifyHtmlPrefix(html: string, syntax: MarkupSyntax = "html"): HtmlPage {
  const { markup, title } = visibleHtmlPrefix(html, syntax);
  const page = { ...pageText(markup), title };
  const wall = inspectWall(html, html.replace(NOSCRIPT, ""), page, { markup, syntax });
  if (wall !== null) return { kind: "gated", wall };
  return prose(page.text) ? { kind: "prose", page, from: "document" } : { kind: "empty" };
}

import assert from "node:assert/strict";
import { test } from "node:test";

import { pillLink, readButton } from "./button.ts";
import { renderToString } from "./html.ts";
import { bellIcon, flameIcon, messageSquareIcon, trendingUpIcon } from "./icons.ts";
import { originMark } from "./origin.ts";
import { stylesheet } from "./styles.ts";
import { motion } from "./styles/motion.ts";
import { shell } from "./styles/shell.ts";
import { submit } from "./styles/submit.ts";
import { timeline } from "./styles/timeline.ts";
import { signal } from "./tier.ts";

const HOSTILE = `"><script>alert(1)</script>`;

interface Rule {
  readonly selector: string;
  readonly body: string;
}

function rules(css: string): Rule[] {
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/gu)].map((match) => ({
    selector: (match[1] ?? "").trim(),
    body: match[2] ?? "",
  }));
}

// The body of every block opened by `open`, found by matching its braces.
function blocks(css: string, open: string): string[] {
  const found: string[] = [];
  for (let at = css.indexOf(open); at >= 0; at = css.indexOf(open, at + 1)) {
    let depth = 0;
    for (let i = at + open.length - 1; i < css.length; i += 1) {
      if (css[i] === "{") depth += 1;
      if (css[i] === "}") depth -= 1;
      if (depth === 0) {
        found.push(css.slice(at + open.length, i));
        break;
      }
    }
  }
  return found;
}

// A selector list split at its top-level commas, not those inside `:is()` and the like.
function selectors(list: string): string[] {
  const found: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < list.length; i += 1) {
    if (list[i] === "(") depth += 1;
    if (list[i] === ")") depth -= 1;
    if (list[i] === "," && depth === 0) {
      found.push(list.slice(from, i).trim());
      from = i + 1;
    }
  }
  return [...found, list.slice(from).trim()];
}

function declarations(css: string, selector: string): string[] {
  return rules(css)
    .filter((rule) => selectors(rule.selector).includes(selector))
    .map((rule) => rule.body.trim());
}

const NARROW = "@media (max-width: 720px) {";
const STILL = "@media (prefers-reduced-motion: no-preference) {";

test("the signal lights as many bars as the tier and hides itself from assistive technology", async () => {
  for (const tier of [1, 2, 3, null] as const) {
    const out = await renderToString(signal(tier));
    assert.match(
      out,
      new RegExp(`class="signal signal-${String(tier ?? 0)}" aria-hidden="true"`, "u"),
    );
    assert.equal(out.match(/<i><\/i\s*>/gu)?.length, 3);
  }
});

test("an origin shows its icon over the generic tile, and only the tile without a usable icon", async () => {
  const withIcon = await renderToString(
    originMark({ name: HOSTILE, icon: "/assets/icons/pi.png" }),
  );
  assert.match(
    withIcon,
    /<span class="tile"\s*><img\s+src="\/assets\/icons\/pi.png\?v=20261211c"\s+alt=""/u,
  );
  assert.match(withIcon, /<span class="origin-name">&quot;&gt;&lt;script&gt;/u);
  assert.doesNotMatch(withIcon, /<script/u);
  for (const icon of [
    null,
    "//evil.example/x.png",
    "https://evil.example/x.png",
    "/a/../b.png",
    "javascript:alert(1)",
  ]) {
    const out = await renderToString(originMark({ name: "Name", icon }));
    assert.doesNotMatch(out, /<img/u, String(icon));
    assert.match(out, /<span class="tile"\s*>\s*<\/span/u);
  }
});

test("reading buttons leave the site only for http(s) with no referrer chain, and stay on it for a path", async () => {
  const original = readButton("https://example.com/a", HOSTILE, "original-strong");
  assert.ok(original !== null);
  assert.equal(
    await renderToString(original),
    `<a class="read read-original-strong" href="https://example.com/a" rel="noopener noreferrer">&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;</a>`,
  );
  for (const href of ["javascript:alert(1)", "/local", null, undefined]) {
    assert.equal(readButton(href, "x", "discussion"), null);
  }
  const inside = readButton("/e/1", "Read", "inside");
  assert.ok(inside !== null);
  assert.equal(await renderToString(inside), `<a class="read read-inside" href="/e/1">Read</a>`);
  const both = readButton("/e/1", "Read the summary", "inside", HOSTILE);
  assert.ok(both !== null);
  assert.equal(
    await renderToString(both),
    `<a class="read read-inside" href="/e/1"><span class="read-long">Read the summary</span><span class="read-short">&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;</span></a>`,
  );
  for (const href of ["https://example.com/", "//example.com/", "/\\example.com", null]) {
    assert.equal(readButton(href, "x", "inside"), null);
  }
  assert.equal(
    await renderToString(pillLink("/e/1", "Read", "primary")),
    `<a class="pill pill-primary" href="/e/1">Read</a>`,
  );
});

test("the icons are decorative inline SVG in the text colour", async () => {
  for (const icon of [bellIcon, trendingUpIcon, flameIcon, messageSquareIcon]) {
    const out = await renderToString(icon);
    assert.match(out, /^<svg\s+class="icon icon-[a-z-]+"/u);
    assert.match(out, /stroke="currentColor"/u);
    assert.match(out, /aria-hidden="true"/u);
  }
});

test("every motion plays only without a reduced-motion preference, and rests in its final state", () => {
  const open = "@media (prefers-reduced-motion: no-preference) {";
  const start = motion.indexOf(open);
  const end = motion.indexOf("\n}\n", start);
  assert.ok(start >= 0 && end > start);
  const guarded = motion.slice(start, end);
  const outside = stylesheet.replace(guarded, "");
  assert.deepEqual(
    [...outside.matchAll(/(?:^|[;{\s])(animation|transition)(?:-[a-z-]+)?:\s*([^;}]*)/gmu)]
      .map((match) => `${match[1] ?? ""}: ${match[2]?.trim() ?? ""}`)
      .filter(
        (rule) => !/^animation: none$/u.test(rule) && !/^animation: (200ms|ease-out)$/u.test(rule),
      ),
    [],
  );
  for (const name of guarded.matchAll(/animation: ([a-z-]+) /gu)) {
    if (name[1] === "none") continue;
    assert.match(motion, new RegExp(`@keyframes ${name[1] ?? ""} \\{ from \\{[^}]+\\} \\}`, "u"));
  }
  assert.match(guarded, /@view-transition \{ navigation: auto; \}/u);
  assert.equal(
    blocks(motion, STILL)[0],
    `${guarded.slice(open.length)}\n`,
    "a block closed at column 0",
  );
});

test("every view transition name is given only without a reduced-motion preference", () => {
  const [guarded = ""] = blocks(motion, STILL);
  const outside = stylesheet.replace(guarded, "");
  assert.doesNotMatch(outside, /view-transition-name|vt-entry-title|::view-transition-group/u);
  assert.doesNotMatch(stylesheet, /view-transition-name: stream;/u);
  assert.match(
    guarded,
    /:root:active-view-transition \.stream-body \{ view-transition-name: stream-body; \}/u,
  );
  assert.match(guarded, /::view-transition-group\(stream-body\) \{ animation-name: none;/u);
  assert.match(
    guarded,
    /::view-transition-old\(stream-body\), ::view-transition-new\(stream-body\) \{ width: 100%; height: auto; \}/u,
  );
});

// A named element is a backdrop root and a stacking context, so a name given at rest would stop
// the header and the filters blurring what is behind them, and would leave the current filter's
// dark group frozen in place while a page changes.
test("nothing is named at rest: a page change names the page, and a filter switch only the filters and the list", () => {
  const [guarded = ""] = blocks(motion, STILL);
  const named = new Map<string, string[]>();
  for (const rule of rules(guarded)) {
    const name = /view-transition-name: ([a-z0-9-]+);/u.exec(rule.body)?.[1];
    if (name === undefined || name === "none") continue;
    for (const one of selectors(rule.selector)) named.set(name, [...(named.get(name) ?? []), one]);
  }
  const page = ":root:active-view-transition:not(.vt-filter) ";
  for (const name of ["site-header", "page-main", "hero", "board", "site-brand", "site-nav"]) {
    assert.ok(
      named.get(name)?.every((one) => one.startsWith(page)),
      name,
    );
  }
  // A switch that keeps the filters in place slides the background under the labels; one that
  // moves them names the bar alone, so it moves as one piece.
  for (const name of ["filter-current", "filter-label-1", "filter-label-8"]) {
    assert.ok(
      named.get(name)?.every((one) => one.startsWith(":root.vt-filter:not(.vt-filter-move) ")),
      name,
    );
  }
  assert.deepEqual(named.get("filter-bar"), [
    ":root:active-view-transition:not(.vt-filter) .filters.merged",
    ":root.vt-filter-move .filters",
  ]);
  for (const part of [".filters", ".filters::before", ".filters .filter"]) {
    assert.match(
      declarations(guarded, `:root.vt-filter-move ${part}`).join(" "),
      /transition: none;/u,
      `a moving bar is captured where it starts and ends, not part way through its own motion: ${part}`,
    );
  }
  assert.deepEqual(named.get("stream-body"), [":root:active-view-transition .stream-body"]);
  assert.deepEqual(named.get("entry-title"), [":root:active-view-transition .vt-entry-title"]);
  assert.deepEqual([...named.keys()].toSorted(), [
    "board",
    "entry-title",
    "filter-bar",
    "filter-current",
    "filter-label-1",
    "filter-label-2",
    "filter-label-3",
    "filter-label-4",
    "filter-label-5",
    "filter-label-6",
    "filter-label-7",
    "filter-label-8",
    "hero",
    "page-main",
    "site-brand",
    "site-header",
    "site-nav",
    "stream-body",
  ]);
  const level = (name: string): number =>
    Number(
      /z-index: (\d+);/u.exec(
        declarations(guarded, `::view-transition-group(${name})`).join(" "),
      )?.[1],
    );
  assert.ok(level("filter-bar") > level("site-header"), "merged filters fade above the header");
});

test("a page reached through a transition does not replay its bars and sparklines", () => {
  const [guarded = ""] = blocks(motion, STILL);
  assert.ok(
    declarations(guarded, ":root.revealed :is(.row, .hero-kicker) .signal i").includes(
      "animation: none;",
    ),
  );
  assert.ok(
    declarations(guarded, ":root.revealed :is(.spark-line, .spark-end)").includes(
      "animation: none;",
    ),
  );
  assert.match(
    guarded,
    /::view-transition-new\(page-main\), ::view-transition-new\(hero\):only-child, ::view-transition-new\(board\):only-child, ::view-transition-new\(stream-body\):only-child \{ animation-name: rise; \}/u,
  );
});

test("an entry title glides under the header without stretching", () => {
  const [guarded = ""] = blocks(motion, STILL);
  assert.deepEqual(declarations(guarded, ":root:active-view-transition .vt-entry-title"), [
    "view-transition-name: entry-title; width: fit-content; max-width: 100%;",
  ]);
  assert.deepEqual(declarations(guarded, ".vt-entry-title .row-link::after"), ["display: none;"]);
  const group = declarations(guarded, "::view-transition-group(entry-title)").join(" ");
  assert.match(group, /z-index: 3;/u);
  assert.match(group, /overflow: clip;/u);
  assert.deepEqual(declarations(guarded, "::view-transition-old(entry-title)"), [
    "width: 100%; height: auto; transform-origin: left top;",
    "animation-duration: 120ms;",
  ]);
  assert.deepEqual(declarations(guarded, "::view-transition-new(entry-title)"), [
    "width: 100%; height: auto; transform-origin: left top;",
    "animation-duration: 280ms;",
  ]);
  assert.match(
    declarations(guarded, "::view-transition-group(site-header)").join(""),
    /z-index: 10;/u,
  );
});

test("the header sticks at one height and never traps the navigation fixed under it", () => {
  assert.deepEqual(declarations(shell, ".site-header"), ["position: sticky; top: 0; z-index: 25;"]);
  assert.match(
    declarations(shell, ".site-header::before").join(" "),
    /position: absolute; inset: 0; z-index: -1;.*pointer-events: none;/u,
  );
  assert.match(declarations(shell, ".site-header .wrap").join(" "), /height: var\(--header-h\);/u);
  assert.match(shell, /:root \{ --header-h: 4\.25rem; --sticky-top: var\(--header-h\); \}/u);
  const narrow = blocks(shell, NARROW).join("");
  assert.match(narrow, /:root \{ --header-h: 3\.25rem; \}/u);
  assert.match(
    declarations(narrow, ".site-nav").join(" "),
    /position: fixed;.*bottom: 0; background: rgb\(255 255 255 \/ 0\.86\);.* backdrop-filter: blur\(12px\);/u,
    "the navigation fixed at the bottom is frosted too",
  );
  for (const rule of rules(stylesheet)) {
    if (!selectors(rule.selector).some((part) => /(?:^|\s)\.site-header$/u.test(part))) continue;
    assert.doesNotMatch(
      rule.body,
      /backdrop-filter|transform|(?:^|[\s;])filter:|contain:|will-change/u,
      rule.selector,
    );
  }
  const [guarded = ""] = blocks(motion, STILL);
  assert.deepEqual(
    declarations(
      blocks(guarded, NARROW).join(""),
      ":root:active-view-transition:not(.vt-filter) .site-header",
    ),
    ["view-transition-name: none;"],
  );
});

test("the filters stick under the header, and anchors land below both", () => {
  assert.match(
    declarations(timeline, ".filters").join(" "),
    /position: sticky; top: var\(--header-h\); z-index: 15;/u,
  );
  assert.match(
    declarations(timeline, ".filters.stuck::before").join(" "),
    /border-bottom-color: var\(--line\);/u,
  );
  const narrow = blocks(timeline, NARROW).join("");
  assert.doesNotMatch(declarations(narrow, ".filters").join(" "), /position:/u);
  assert.doesNotMatch(narrow, /\.filters::before/u, "the frosted backdrop is drawn at every width");
  assert.match(
    declarations(shell, "#main").join(" "),
    /scroll-margin-top: calc\(var\(--sticky-top\) \+ 1rem\);/u,
  );
  assert.match(
    declarations(submit, ".recent-row").join(" "),
    /scroll-margin-top: calc\(var\(--sticky-top\) \+ 1rem\);/u,
  );
});

test("the stuck filters frost the rows under them without the script, and add only a hairline with it", () => {
  const wide = timeline.slice(0, timeline.indexOf(NARROW));
  assert.match(
    declarations(wide, ".filters::before").join(" "),
    /border-bottom: 1px solid transparent; background: rgb\(247 245 240 \/ 0\.86\);.*backdrop-filter: blur\(12px\);/u,
  );
  const narrow = blocks(timeline, NARROW).join("");
  assert.doesNotMatch(declarations(narrow, ".filters").join(" "), /background|overflow/u);
  assert.match(
    declarations(narrow, ".filters ul").join(" "),
    /flex-wrap: wrap;/u,
    "a narrow screen wraps the filters rather than hiding some behind a scroll",
  );
  assert.doesNotMatch(declarations(narrow, ".filters ul").join(" "), /overflow/u);
  for (const rule of rules(timeline)) {
    if (!rule.selector.includes(".stuck")) continue;
    assert.equal(rule.body.trim(), "border-bottom-color: var(--line);", rule.selector);
  }
  assert.doesNotMatch(declarations(wide, ".filters").join(" "), /margin|pointer-events/u);
});

test("merged filters move by a transform alone, above the header, and only their links take the pointer", () => {
  assert.deepEqual(declarations(timeline, ".filters.merged"), [
    "z-index: 26; pointer-events: none;",
  ]);
  assert.deepEqual(declarations(timeline, ".filters.merged::before"), ["opacity: 0;"]);
  assert.deepEqual(declarations(timeline, ".filters.merged .filter"), [
    "transform: translate(var(--merge-x, 0), var(--merge-y, 0)); pointer-events: auto;",
  ]);
  assert.deepEqual(declarations(timeline, ".filters.moving .filter"), ["pointer-events: none;"]);
  assert.match(
    declarations(timeline, ".filters li::after").join(" "),
    /position: absolute;.*pointer-events: none;/u,
  );
  assert.deepEqual(declarations(timeline, ".filters.moving li::after"), ["pointer-events: auto;"]);
  assert.deepEqual(declarations(timeline, ".filters.merged li::after"), [
    "transform: translate(var(--merge-x, 0), var(--merge-y, 0));",
  ]);
  assert.deepEqual(declarations(timeline, ".filters.moving"), ["z-index: 26;"]);
  const [guarded = ""] = blocks(motion, STILL);
  const link = ":root.chrome-ready .filters .filter";
  assert.match(declarations(guarded, link).join(" "), /transition: transform.*--dock-order/u);
  assert.deepEqual(declarations(guarded, ".filters li:nth-last-child(2)"), ["--dock-order: 1;"]);
  assert.deepEqual(declarations(guarded, ".filters li:nth-last-child(3)"), ["--dock-order: 2;"]);
  assert.deepEqual(declarations(guarded, ".filters li:nth-last-child(n+4)"), ["--dock-order: 3;"]);
  assert.deepEqual(declarations(motion.replace(guarded, ""), link), []);
});

test("submission cards keep a gap and anchor their unshadowed arrows to the status control", () => {
  assert.match(declarations(submit, ".recent-list").join(" "), /padding: 0\.625rem 0 0;/u);
  assert.match(
    declarations(submit, ".recent-current::before").join(" "),
    /inset: 0\.375rem -0\.75rem;.*background: var\(--gold-1\);/u,
  );
  assert.match(declarations(submit, ".status-toggle").join(" "), /position: relative;/u);
  assert.match(
    declarations(submit, ".status-toggle::after").join(" "),
    /left: 50%;.*rotate\(45deg\)/u,
  );
  assert.match(
    declarations(submit, ".status.above .status-toggle::after").join(" "),
    /bottom:.*rotate\(225deg\)/u,
  );
  assert.match(
    declarations(submit, ".status.above .status-card").join(" "),
    /bottom: calc\(100% \+ 0\.625rem\)/u,
  );
  assert.doesNotMatch(declarations(submit, ".status-card").join(" "), /box-shadow/u);
  assert.deepEqual(declarations(submit, ".status.measuring .status-card"), [
    "display: block; visibility: hidden;",
  ]);
  assert.match(declarations(submit, ".status-card")[0] ?? "", /var\(--status-max-width, 50vw\)/u);
  assert.match(blocks(submit, NARROW).join(""), /var\(--status-max-width, 100vw\)/u);
});

test("on a narrow screen a gliding title passes under the header's backdrop", () => {
  const narrow = blocks(shell, NARROW).join("");
  assert.deepEqual(declarations(narrow, ".site-header::before"), ["content: none;"]);
  assert.match(
    declarations(narrow, ".brand::before").join(" "),
    /content: ""; position: absolute; inset: 0; z-index: -1;.*pointer-events: none;/u,
  );
  assert.match(
    declarations(narrow, ".brand::before").join(" "),
    /background: rgb\(247 245 240 \/ 0\.86\);.*backdrop-filter: blur\(12px\);/u,
  );
  assert.deepEqual(
    declarations(narrow, ":root:is(.scrolled, :not(.page-scroll-ready)) .brand::before"),
    ["border-bottom-color: var(--line);"],
  );
  assert.doesNotMatch(
    declarations(shell, ".brand").join(" "),
    /position:/u,
    "the header stays the backdrop's containing block",
  );
  const [guarded = ""] = blocks(motion, STILL);
  const moving = blocks(guarded, NARROW).join("");
  assert.deepEqual(declarations(moving, ":root:active-view-transition:not(.vt-filter) .brand"), [
    "view-transition-name: site-brand;",
  ]);
  // A named brand blurs nothing behind it, so while a page changes its backdrop is opaque.
  assert.deepEqual(
    declarations(
      guarded,
      ":root:active-view-transition:not(.vt-filter) :is(.site-header, .brand)::before",
    ),
    ["background: var(--paper);"],
  );
  const level = (name: string): number =>
    Number(
      /z-index: (\d+);/u.exec(
        declarations(guarded, `::view-transition-group(${name})`).join(" "),
      )?.[1],
    );
  assert.ok(level("site-brand") > level("entry-title"));
  assert.ok(level("site-nav") > level("entry-title"));
});

test("an icon that fails to load is covered by the generic tile, which browsers draw only then", () => {
  assert.match(
    stylesheet,
    /\.tile img::after \{ content: ""; position: absolute; inset: 0; background: var\(--wash\);/u,
  );
});

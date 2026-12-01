import assert from "node:assert/strict";
import { test } from "node:test";

import { externalButton, pillLink } from "./button.ts";
import { renderToString } from "./html.ts";
import { bellIcon, externalLinkIcon, trendingUpIcon } from "./icons.ts";
import { originMark } from "./origin.ts";
import { stylesheet } from "./styles.ts";
import { motion } from "./styles/motion.ts";
import { signal } from "./tier.ts";

const HOSTILE = `"><script>alert(1)</script>`;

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
  assert.match(withIcon, /<span class="tile"\s*><img\s+src="\/assets\/icons\/pi.png"\s+alt=""/u);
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

test("the external button links only to http(s) with no referrer chain, and pills link on the site", async () => {
  const button = externalButton("https://example.com/a", HOSTILE);
  assert.ok(button !== null);
  const out = await renderToString(button);
  assert.match(
    out,
    /<a class="button-external" href="https:\/\/example.com\/a" rel="noopener noreferrer"/u,
  );
  assert.match(out, /<span class="button-label">&quot;&gt;&lt;script&gt;/u);
  assert.match(out, /class="icon icon-external-link"/u);
  for (const href of ["javascript:alert(1)", "/local", null, undefined]) {
    assert.equal(externalButton(href, "x"), null);
  }
  assert.equal(
    await renderToString(pillLink("/e/1", "Read", "primary")),
    `<a class="pill pill-primary" href="/e/1">Read</a>`,
  );
});

test("the icons are decorative inline SVG in the text colour", async () => {
  for (const icon of [externalLinkIcon, bellIcon, trendingUpIcon]) {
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
});

test("an icon that fails to load is covered by the generic tile, which browsers draw only then", () => {
  assert.match(
    stylesheet,
    /\.tile img::after \{ content: ""; position: absolute; inset: 0; background: var\(--wash\);/u,
  );
});

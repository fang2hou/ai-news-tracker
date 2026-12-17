import { addDays, entryPath, issueId, issuePath, zonedInstant } from "@tracker/engine";
import type { Digest, DigestParagraph, EngineStore, Issue } from "@tracker/engine";
import { formatDay, formatMoment, formatWeekday } from "@tracker/locale";
import {
  edgeTitle,
  html,
  newspaperIcon,
  nothing,
  notice,
  pillLink,
  prose,
  proseText,
} from "@tracker/ui";
import type { Html } from "@tracker/ui";

import { page } from "../context.ts";
import type { PageContext } from "../context.ts";

export const ISSUES_PER_PAGE = 20;
const DESCRIPTION_LIMIT = 200;

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

function clip(text: string, limit: number): string {
  const parts = Array.from(graphemes.segment(text), (part) => part.segment);
  return parts.length <= limit
    ? text
    : `${parts
        .slice(0, limit - 1)
        .join("")
        .trimEnd()}…`;
}

export interface DigestDeps {
  readonly store: EngineStore;
  readonly digests: readonly Digest[];
}

/** The digest an archive or issue path names, or null. */
export function findDigest(deps: DigestDeps, id: string): Digest | null {
  return deps.digests.find((digest) => digest.id === id) ?? null;
}

/** An issue readers may see: written, and out. */
export async function findIssue(
  ctx: PageContext,
  deps: DigestDeps,
  digest: Digest,
  period: string,
): Promise<Issue | null> {
  const issue = await deps.store.getIssue(issueId(digest.id, period));
  if (issue === null || issue.state !== "written" || issue.publishAt > ctx.now) return null;
  return issue;
}

// A day's issue is named by the day its window closes; a week's by the days it covers.
function dateOf(ctx: PageContext, digest: Digest, issue: Issue): string {
  const end = formatDay(ctx.pack.id, issue.windowEnd, ctx.timeZone);
  if (digest.schedule.every === "day") return end;
  const start = formatDay(ctx.pack.id, issue.windowStart, ctx.timeZone);
  // The calendar day before the closing day, read at noon: a day of the week may be 23 or 25
  // hours long, so subtracting 24 hours from the close can land on the wrong day.
  const lastDay = zonedInstant(addDays(issue.period, -1), "12:00", ctx.timeZone);
  const last = formatDay(ctx.pack.id, lastDay, ctx.timeZone);
  return ctx.pack.label("site.digest.range", { start, end: last });
}

// What the archive is: when the digest's window closes, on its schedule.
function cadenceLine(ctx: PageContext, digest: Digest): string {
  const { every, weekday, closesAt } = digest.schedule;
  return every === "day"
    ? ctx.pack.label("site.digest.cadence.day", { time: closesAt })
    : ctx.pack.label("site.digest.cadence.week", {
        weekday: formatWeekday(ctx.pack.id, weekday ?? 1),
        time: closesAt,
      });
}

// What the issue is: the day or days it is named by, then the span of time it covers, which stays
// on one line so a narrow screen breaks between the two, not inside the span.
function issueLine(ctx: PageContext, digest: Digest, issue: Issue): Html {
  const window = ctx.pack.label("site.digest.window", {
    start: formatMoment(ctx.pack.id, issue.windowStart, ctx.timeZone, ctx.now),
    end: formatMoment(ctx.pack.id, issue.windowEnd, ctx.timeZone, ctx.now),
  });
  return html`${dateOf(ctx, digest, issue)} · <span class="issue-window">${window}</span>`;
}

function refs(ctx: PageContext, paragraph: DigestParagraph): Html {
  if (paragraph.refs.length === 0) return nothing;
  return html`<ul class="issue-refs" aria-label="${ctx.pack.label("site.digest.refs")}">
    ${paragraph.refs.map(
      (ref) =>
        html`<li>
          <a class="issue-ref" href="${ctx.sitePath(entryPath(ref.entry))}">${ref.label}</a>
        </li>`,
    )}
  </ul>`;
}

/** One issue: its date, headline and lede, then each section with links to its entries. */
export function issuePage(ctx: PageContext, digest: Digest, issue: Issue): Html {
  const label = ctx.pack.label.bind(ctx.pack);
  const body = issue.body;
  if (body === null) throw new Error(`The issue ${issue.id} has no body`);
  const title = digest.title[ctx.pack.id];
  const first = body.sections[0]?.paragraphs[0]?.text ?? "";
  const description = clip(proseText(body.lede ?? first), DESCRIPTION_LIMIT);
  const archive = issuePath(digest.id);
  return page(ctx, {
    title: `${proseText(body.headline)} · ${title} · ${label("site.name")}`,
    description,
    path: issuePath(digest.id, issue.period),
    section: archive,
    openGraph: {
      type: "article",
      title: proseText(body.headline),
      description,
      publishedTime: new Date(issue.publishAt).toISOString(),
    },
    main: html`${edgeTitle(title, issueLine(ctx, digest, issue), newspaperIcon)}
      <article class="issue">
        <header class="issue-head">
          <h2 class="issue-title">${prose(body.headline)}</h2>
          ${body.lede === null ? nothing : html`<p class="issue-lede">${prose(body.lede)}</p>`}
        </header>
        <div class="issue-body">
          ${body.sections.map(
            (section) =>
              html`<section class="issue-section">
                <h3>${prose(section.heading)}</h3>
                ${section.paragraphs.map(
                  (paragraph) =>
                    html`<p class="issue-text">${prose(paragraph.text)}</p>
                      ${refs(ctx, paragraph)}`,
                )}
              </section>`,
          )}
        </div>
        <p class="pager">
          ${pillLink(ctx.sitePath(archive), label("site.digest.past", { title }), "outline")}
        </p>
      </article>`,
  });
}

function archivePath(digest: Digest, before?: string): string {
  const path = issuePath(digest.id);
  return before === undefined ? path : `${path}?before=${encodeURIComponent(before)}`;
}

/** A digest's published issues, newest first, a page at a time before the period `before`. */
export async function archivePage(
  ctx: PageContext,
  deps: DigestDeps,
  digest: Digest,
  before?: string,
): Promise<Html> {
  const label = ctx.pack.label.bind(ctx.pack);
  const listed = await deps.store.listIssues({
    digest: digest.id,
    now: ctx.now,
    limit: ISSUES_PER_PAGE + 1,
    ...(before === undefined ? {} : { before }),
  });
  const issues = listed.slice(0, ISSUES_PER_PAGE);
  const last = issues.at(-1);
  const more = listed.length > ISSUES_PER_PAGE && last !== undefined;
  const title = digest.title[ctx.pack.id];
  const pager =
    before === undefined && !more
      ? nothing
      : html`<p class="pager">
          ${
            before === undefined
              ? nothing
              : pillLink(
                  ctx.sitePath(archivePath(digest)),
                  label("site.timeline.newest"),
                  "outline",
                )
          }
          ${
            more
              ? html`<a
                  class="pill pill-outline pager-next"
                  href="${ctx.sitePath(archivePath(digest, last.period))}"
                  rel="next"
                  >${label("site.timeline.loadMore")}</a
                >`
              : nothing
          }
        </p>`;
  return page(ctx, {
    title: `${title} · ${label("site.name")}`,
    description: label("site.tagline"),
    path: archivePath(digest, before),
    section: issuePath(digest.id),
    openGraph: {
      type: "website",
      title: `${title} · ${label("site.name")}`,
      description: label("site.tagline"),
    },
    main: html`${edgeTitle(title, cadenceLine(ctx, digest), newspaperIcon)}
    ${
      issues.length === 0
        ? notice(label("site.digest.empty"), "empty")
        : html`<ol class="rows issue-list">
            ${issues.map((issue) => {
              const heads = (issue.body?.sections ?? []).map((section) =>
                proseText(section.heading),
              );
              return html`<li class="row issue-row">
                <time class="row-time" datetime="${new Date(issue.windowEnd).toISOString()}"
                  >${dateOf(ctx, digest, issue)}</time
                >
                <div class="row-text">
                  <h2 class="row-title">
                    <a class="row-link" href="${ctx.sitePath(issuePath(digest.id, issue.period))}"
                      >${prose(issue.body?.headline ?? "")}</a
                    >
                  </h2>
                  ${heads.length === 0 ? nothing : html`<p class="row-summary">${heads.join(" · ")}</p>`}
                </div>
              </li>`;
            })}
          </ol>`
    }
    ${pager}`,
  });
}

import { RUBRIC_DIMENSIONS, rubricImportance } from "@tracker/editorial";
import { entryPath } from "@tracker/engine";
import type { Entry, PageContext, Reading, SourcePage } from "@tracker/engine";
import { formatDateTime, formatRelativeTime } from "@tracker/locale";
import {
  displayHost,
  dotList,
  edgeTitle,
  hiddenField,
  html,
  nothing,
  notice,
  postForm,
  scoreBand,
  scoreRow,
  statusCard,
  textArea,
  textField,
  timeDisplay,
  toSafeHtml,
} from "@tracker/ui";
import type { Html } from "@tracker/ui";

import { rowAnchor } from "../actions/form.ts";
import type { SubmissionsConfig } from "../config.ts";
import { decideSubmission } from "../decide.ts";
import { MAX_NOTE_CHARS, factsSchema } from "../facts.ts";
import type { Facts } from "../facts.ts";
import { judgmentSchema, scoresOf, weakestDimension } from "../judgment.ts";
import type { Judgment } from "../judgment.ts";
import { DIMENSION_LABELS, PAGE_LABELS, PAGE_NAV, fill } from "../labels.ts";
import type { CardReason, FormErrorCode, PageLabels, StatusCode } from "../labels.ts";
import { submittedLink } from "../link.ts";
import { recentSubmissions } from "../recent.ts";

// The newest submissions the page lists.
const SHOWN = 10;
const FORM_ERRORS: readonly FormErrorCode[] = ["url", "passphrase", "unavailable"];

interface Row {
  readonly entry: Entry;
  readonly facts: Facts | null;
  readonly reading: Reading | null;
  readonly judgment: Judgment | null;
}

function statusOf(entry: Entry): StatusCode {
  if (entry.listedAt !== null) return "published";
  if (entry.outcome === null && (entry.status === "queued" || entry.status === "reading")) {
    return "pending";
  }
  return "declined";
}

async function rowOf(ctx: PageContext, key: string): Promise<Row | null> {
  const entry = await ctx.entries.get(key);
  if (entry === null) return null;
  const reading = await ctx.entries.reading(key);
  const facts = factsSchema.safeParse(entry.facts);
  const judgment =
    reading === null || reading.document === null
      ? null
      : judgmentSchema.safeParse(reading.judgment);
  return {
    entry,
    facts: facts.success ? facts.data : null,
    reading,
    judgment: judgment !== null && judgment.success ? judgment.data : null,
  };
}

// The newest submissions, with the one the reader was sent back to first when it is older.
async function rows(ctx: PageContext, focus: string | null): Promise<Row[]> {
  const keys = (await recentSubmissions(ctx.state, SHOWN)).map((row) => row.key);
  if (focus !== null && !keys.includes(focus)) keys.unshift(focus);
  const found = await Promise.all(keys.map((key) => rowOf(ctx, key)));
  return found.filter((row): row is Row => row !== null);
}

function reasonOf(config: SubmissionsConfig, row: Row, status: StatusCode): CardReason {
  if (row.judgment === null) {
    return row.reading === null || row.reading.nothingReason === null ? "failed" : "nothing";
  }
  if (status === "declined") return weakestDimension(row.judgment);
  const decided = decideSubmission(config, {
    facts: row.facts ?? { note: null, submitter: null },
    tags: [],
    publishedAt: null,
    judgment: row.judgment,
  });
  return decided.outcome === "notify" ? "passed" : "promoted";
}

function cardOf(
  ctx: PageContext,
  config: SubmissionsConfig,
  labels: PageLabels,
  row: Row,
  status: StatusCode,
): Html {
  if (status === "pending") return html`<p class="card-reason">${labels.pending}</p>`;
  const { judgment } = row;
  const dimensions = DIMENSION_LABELS[ctx.locale.id];
  const forcible =
    status === "declined" && judgment !== null && ctx.identity !== null && row.reading !== null;
  return html`<p class="card-title">${labels.cardTitle[status]}</p>
    <p class="card-reason">${labels.reasons[reasonOf(config, row, status)]}</p>
    ${
      judgment === null
        ? nothing
        : html`<dl class="card-rows">
              ${RUBRIC_DIMENSIONS.map((dimension) =>
                scoreRow(dimensions[dimension], judgment[dimension].score, judgment[dimension].why),
              )}
            </dl>
            ${scoreBand(
              labels.importance,
              fill(labels.importanceValue, { importance: rubricImportance(scoresOf(judgment)) }),
              fill(labels.bar, { min: config.minImportance }),
            )}`
    }
    ${
      forcible
        ? postForm(`/s/submissions/force`, hiddenField("url", row.entry.key), labels.force, true)
        : nothing
    }`;
}

function titleOf(row: Row): string {
  const headline = row.reading?.document?.headline;
  if (headline !== undefined) return headline;
  const url = new URL(row.entry.url);
  return `${displayHost(url.href)}${url.pathname === "/" ? "" : url.pathname}`;
}

function recentRow(
  ctx: PageContext,
  config: SubmissionsConfig,
  labels: PageLabels,
  row: Row,
  focus: string | null,
): Html {
  const status = statusOf(row.entry);
  const anchor = rowAnchor(row.entry.id);
  const current = row.entry.key === focus;
  const title = titleOf(row);
  const name = row.facts?.submitter?.name ?? null;
  const at = row.entry.firstSeenAt;
  return html`<li class="recent-row${current ? " recent-current" : ""}" id="${anchor}">
    <div>
      <p class="recent-title">
        ${row.entry.listedAt === null ? title : html`<a href="${entryPath(row.entry.id)}">${title}</a>`}
      </p>
      <p class="recent-meta">
        ${name === null ? nothing : html`<span class="recent-by">${name}</span>`}
        ${timeDisplay({
          iso: new Date(at).toISOString(),
          text: formatRelativeTime(ctx.locale.id, at, ctx.now()),
          title: formatDateTime(ctx.locale.id, at, ctx.timeZone),
        })}
      </p>
    </div>
    ${statusCard({
      id: `${anchor}-card`,
      label: labels.status[status],
      tone: status,
      card: cardOf(ctx, config, labels, row, status),
      open: current,
    })}
  </li>`;
}

function form(
  config: SubmissionsConfig,
  labels: PageLabels,
  error: FormErrorCode | null,
  typed: string,
): Html {
  const passphrase =
    config.access === "identity"
      ? nothing
      : textField({
          name: "passphrase",
          label: labels.passphrase,
          type: "password",
          required: true,
          autocomplete: "current-password",
          error: error === "passphrase" ? labels.errors.passphrase : null,
        });
  return html`<section class="form-card">
    ${error === "unavailable" ? notice(labels.errors.unavailable, "warning") : nothing}
    ${postForm(
      `/s/submissions/submit`,
      html`${textField({
        name: "url",
        label: labels.url,
        type: "url",
        placeholder: labels.urlPlaceholder,
        value: typed,
        required: true,
        autocomplete: "url",
        maxLength: 2048,
        error: error === "url" ? labels.errors.url : null,
      })}
      ${textArea({ name: "note", label: labels.note, placeholder: labels.notePlaceholder, maxLength: MAX_NOTE_CHARS })}
      ${passphrase}`,
      labels.submit,
    )}
  </section>`;
}

/**
 * The submission page at `/s/submissions/`: the form, the criteria, and the newest submissions,
 * each with a status that opens its review card. A reader sent back by an action sees the
 * submission or the form error the action named. The form is left out on an identity deployment
 * for a reader the platform did not identify, and a declined submission's card offers to publish
 * it anyway only to an identified reader.
 */
export function submitPage(config: SubmissionsConfig): SourcePage {
  return {
    nav: PAGE_NAV,
    async render(ctx, request) {
      const labels = PAGE_LABELS[ctx.locale.id];
      const params = request.url.searchParams;
      const code = params.get("error");
      const error = FORM_ERRORS.find((one) => one === code) ?? null;
      const asked = params.get("url") ?? "";
      const focus = error === null ? (submittedLink(asked)?.url ?? null) : null;
      const shown = await rows(ctx, focus);
      const canSubmit = config.access !== "identity" || ctx.identity !== null;
      const markup = html`${edgeTitle(labels.title)}
        <div class="submit-grid">
          <div class="submit-main">
            ${canSubmit ? form(config, labels, error, error === null ? "" : asked) : nothing}
            <section class="submit-section" aria-labelledby="criteria-title">
              <h2 id="criteria-title" class="section-title">${labels.criteriaTitle}</h2>
              ${dotList(labels.criteria)}
            </section>
            ${
              shown.length === 0
                ? nothing
                : html`<section class="submit-section" aria-labelledby="recent-title">
                    <h2 id="recent-title" class="section-title">${labels.recentTitle}</h2>
                    <ol class="recent-list">
                      ${shown.map((row) => recentRow(ctx, config, labels, row, focus))}
                    </ol>
                  </section>`
            }
          </div>
        </div>`;
      return { title: labels.nav, html: await toSafeHtml(markup) };
    },
  };
}

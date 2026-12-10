import { RUBRIC_DIMENSIONS } from "@tracker/editorial";
import { entryPath } from "@tracker/engine";
import type { PageContext, SourcePage } from "@tracker/engine";
import { formatDateTime, formatRelativeTime } from "@tracker/locale";
import {
  dotList,
  edgeTitle,
  hiddenField,
  html,
  nothing,
  notice,
  postForm,
  prose,
  codeBlock,
  copyButton,
  nameList,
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
import { callableTools, mcpEnabled } from "../actions/mcp.ts";
import type { SubmissionsConfig } from "../config.ts";
import { MAX_NOTE_CHARS } from "../facts.ts";
import { DIMENSION_LABELS, PAGE_LABELS, PAGE_NAV, fill } from "../labels.ts";
import type { FormErrorCode, PageLabels, StatusCode } from "../labels.ts";
import { submittedLink } from "../link.ts";
import { recentSubmissions } from "../recent.ts";
import { importanceOf, reasonOf, statusOf, submissionOf, titleOf } from "../view.ts";
import type { Submission } from "../view.ts";

// The newest submissions the page lists.
const SHOWN = 10;
const FORM_ERRORS: readonly FormErrorCode[] = ["url", "passphrase", "unavailable"];

// The newest submissions, with the one the reader was sent back to first when it is older.
async function rows(ctx: PageContext, focus: string | null): Promise<Submission[]> {
  const keys = (await recentSubmissions(ctx.state, SHOWN)).map((row) => row.key);
  if (focus !== null && !keys.includes(focus)) keys.unshift(focus);
  const found = await Promise.all(keys.map((key) => submissionOf(ctx.entries, key)));
  return found.filter((row): row is Submission => row !== null);
}

function cardOf(
  ctx: PageContext,
  config: SubmissionsConfig,
  labels: PageLabels,
  row: Submission,
  status: StatusCode,
): Html {
  if (status === "pending") {
    return html`<p class="card-reason">
      ${row.entry.status === "reading" ? labels.reading : labels.waiting}
    </p>`;
  }
  const { judgment } = row;
  const dimensions = DIMENSION_LABELS[ctx.locale.id];
  const forcible =
    status === "declined" && judgment !== null && ctx.identity !== null && row.reading !== null;
  return html`<p class="card-title">${labels.cardTitle[status]}</p>
    <p class="card-reason">${labels.reasons[reasonOf(config, row) ?? "failed"]}</p>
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
              fill(labels.importanceValue, { importance: importanceOf(judgment) }),
              fill(labels.bar, { min: config.minImportance }),
            )}`
    }
    ${
      forcible
        ? postForm(
            ctx.sitePath("/s/submissions/force"),
            hiddenField("url", row.entry.key),
            labels.force,
            true,
          )
        : nothing
    }`;
}

function recentRow(
  ctx: PageContext,
  config: SubmissionsConfig,
  labels: PageLabels,
  row: Submission,
  focus: string | null,
): Html {
  const status = statusOf(row.entry);
  const anchor = rowAnchor(row.entry.id);
  const current = row.entry.key === focus;
  const headline = row.reading?.document?.headline;
  const title = headline === undefined ? titleOf(row) : prose(headline);
  const name = row.facts?.submitter?.name ?? null;
  const at = row.entry.firstSeenAt;
  const pendingState = status === "pending" ? row.entry.status : null;
  const statusTone =
    status === "pending" ? (row.entry.status === "queued" ? "waiting" : "reviewing") : status;
  const statusLabel =
    status === "pending"
      ? row.entry.status === "queued"
        ? labels.waitingStatus
        : labels.status.pending
      : labels.status[status];
  return html`<li
    class="recent-row${current ? " recent-current" : ""}"
    id="${anchor}"
    ${pendingState === null ? nothing : html`data-review-state="${pendingState}"`}
  >
    <div>
      <p class="recent-title">
        ${row.entry.listedAt === null ? title : html`<a href="${ctx.sitePath(entryPath(row.entry.id))}">${title}</a>`}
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
      label: statusLabel,
      tone: statusTone,
      card: cardOf(ctx, config, labels, row, status),
    })}
  </li>`;
}

function form(
  ctx: PageContext,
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
  return html`<section
    class="form-card"
    ${config.access === "identity" ? html` data-auth-required` : nothing}
  >
    <p class="notice" data-session-expired role="alert" hidden>${labels.sessionExpired}</p>
    ${error === "unavailable" ? notice(labels.errors.unavailable, "warning") : nothing}
    ${postForm(
      ctx.sitePath("/s/submissions/submit"),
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

// How an MCP client is pointed at this site: the endpoint on the origin the reader used, and on a
// passphrase deployment the bearer token, which only its holder knows, as a placeholder.
function mcpPanel(
  ctx: PageContext,
  config: SubmissionsConfig,
  labels: PageLabels,
  origin: string,
): Html {
  const server = {
    url: `${origin}${ctx.sitePath("/s/submissions/mcp")}`,
    ...(config.access === "identity" ? {} : { headers: { Authorization: "Bearer <token>" } }),
  };
  const snippet = JSON.stringify({ mcpServers: { "ai-news-tracker": server } }, null, 2);
  return html`<aside class="side-panel" aria-labelledby="mcp-title">
    <h2 id="mcp-title" class="side-title">${labels.mcp.title}</h2>
    <p class="side-lede">${labels.mcp.lede}</p>
    ${codeBlock("mcp-config", snippet)}
    ${copyButton("mcp-config", labels.mcp.copy, labels.mcp.copied)}
    <h3 class="side-subtitle">${labels.mcp.tools}</h3>
    ${nameList(
      callableTools(ctx.identity).map((name) => ({ name, text: labels.mcp.toolText[name] })),
    )}
  </aside>`;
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
      const markup = html`<div class="submit-page">
        ${edgeTitle(labels.title)}
        <div class="submit-grid">
          <div class="submit-main">
            ${canSubmit ? form(ctx, config, labels, error, error === null ? "" : asked) : nothing}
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
          ${mcpEnabled(config) ? mcpPanel(ctx, config, labels, request.url.origin) : nothing}
        </div>
      </div>`;
      return { title: labels.nav, html: await toSafeHtml(markup) };
    },
  };
}

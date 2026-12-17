import type { EngineStore, Incident, Stage } from "@tracker/engine";
import { html } from "@tracker/ui";
import type { Html } from "@tracker/ui";

import { absoluteTime, page } from "../context.ts";
import type { PageContext } from "../context.ts";
import { timeDisplay } from "@tracker/ui";

// A character no label contains, so the time element can sit where the locale puts `{time}`.
const SLOT = "\u0000";

const STAGE_ORDER: readonly Stage[] = ["poll", "read", "digest", "deliver"];

function failingSince(ctx: PageContext, at: number): Html {
  const [before = "", after = ""] = ctx.pack
    .label("site.status.failingSince", { time: SLOT })
    .split(SLOT);
  return html`${before}${timeDisplay(absoluteTime(ctx, at))}${after}`;
}

// Only the error code is shown: an incident's message can carry upstream text and internal detail.
function incidentRow(ctx: PageContext, incident: Incident): Html {
  return html`<li class="incident">
    <span class="incident-stage">${ctx.pack.label(`site.status.stage.${incident.stage}`)}</span>
    <span class="incident-since">${failingSince(ctx, incident.openedAt)}</span>
    <span class="incident-code"
      >${ctx.pack.label("site.status.errorCode")} <code>${incident.lastErrorCode}</code></span
    >
  </li>`;
}

// An incident names what is broken: a source for polling and analysis, a digest for writing, an
// output for delivery.
// The stage label under each name says which.
export async function statusPage(ctx: PageContext, store: EngineStore): Promise<Html> {
  const incidents = await store.listOpenIncidents();
  const bySubject = Map.groupBy(incidents, (incident) => incident.subject);
  const subjects = [...bySubject.keys()].toSorted();
  const label = ctx.pack.label.bind(ctx.pack);
  const body =
    subjects.length === 0
      ? html`<p class="status-ok">${label("site.status.allHealthy")}</p>`
      : html`<ul class="incidents">
          ${subjects.map((subject) => {
            const rows = (bySubject.get(subject) ?? []).toSorted(
              (a, b) => STAGE_ORDER.indexOf(a.stage) - STAGE_ORDER.indexOf(b.stage),
            );
            return html`<li class="incident-source">
              <h2>${subject}</h2>
              <ul>
                ${rows.map((incident) => incidentRow(ctx, incident))}
              </ul>
            </li>`;
          })}
        </ul>`;
  return page(ctx, {
    title: `${label("site.status.heading")} · ${label("site.name")}`,
    description: label("site.tagline"),
    path: "/status",
    section: null,
    main: html`<div class="page-head"><h1>${label("site.status.heading")}</h1></div>
      ${body}`,
  });
}

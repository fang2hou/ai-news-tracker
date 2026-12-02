import { html, nothing, pillLink } from "@tracker/ui";
import type { Html } from "@tracker/ui";

import { page } from "../context.ts";
import type { PageContext } from "../context.ts";

export function errorPage(ctx: PageContext, kind: "notFound" | "generic"): Html {
  const label = ctx.pack.label.bind(ctx.pack);
  const message = label(kind === "notFound" ? "site.error.notFound" : "site.error.generic");
  return page(ctx, {
    title: `${message} · ${label("site.name")}`,
    description: message,
    path: null,
    section: null,
    main: html`<div class="error-page">
      <h1>${message}</h1>
      ${
        kind === "notFound"
          ? html`<p>${pillLink(ctx.sitePath("/"), label("site.entry.back"), "outline")}</p>`
          : nothing
      }
    </div>`,
  });
}

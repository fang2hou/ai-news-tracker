import type { SourceAction } from "@tracker/engine";

import type { Facts } from "../facts.ts";
import { submittedLink } from "../link.ts";
import { FORM_TYPE, backToPage, rowAnchor } from "./form.ts";

/**
 * "Publish it anyway": an identified request asks the engine to promote a submission whatever its
 * verdict said. Without an identity it is refused and nothing changes. The page comes back
 * showing the submission.
 */
export function forceAction(): SourceAction<Facts> {
  return {
    accepts: [FORM_TYPE],
    async handle(ctx, request) {
      if (request.method !== "POST") {
        return new Response(null, { status: 405, headers: { allow: "POST" } });
      }
      if (ctx.identity === null) return new Response(null, { status: 403 });
      const form = new URLSearchParams(await request.text());
      const link = submittedLink(form.get("url") ?? "");
      if (link === null) return new Response(null, { status: 400 });
      const promoted = await ctx.entries.promote(link.url, ctx.identity);
      const entry = await ctx.entries.get(link.url);
      ctx.log.info("submissions.forced", { entry: entry?.id ?? null, promoted });
      return backToPage(ctx, { url: link.url }, entry === null ? undefined : rowAnchor(entry.id));
    },
  };
}

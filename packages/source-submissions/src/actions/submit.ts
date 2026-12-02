import type { SourceAction } from "@tracker/engine";

import type { SubmissionsConfig } from "../config.ts";
import { MAX_NOTE_CHARS } from "../facts.ts";
import type { Facts } from "../facts.ts";
import { submittedLink } from "../link.ts";
import { remember } from "../recent.ts";
import { FORM_TYPE, backToPage, mayAccess, rowAnchor } from "./form.ts";

/**
 * The form's post: a URL, an optional note, and the passphrase on a passphrase deployment. A
 * public http or https link is proposed under the form it is kept in, with the note and the
 * submitter's name, and remembered among the recent submissions; a link already submitted is not
 * proposed again. Either way the page comes back showing it. Nothing here fetches the link or
 * asks a model: the engine reads it on its normal path.
 */
export function submitAction(config: SubmissionsConfig): SourceAction<Facts> {
  return {
    accepts: [FORM_TYPE],
    async handle(ctx, request) {
      if (request.method !== "POST") {
        return new Response(null, { status: 405, headers: { allow: "POST" } });
      }
      const form = new URLSearchParams(await request.text());
      const given = form.get("url") ?? "";
      const access = await mayAccess(ctx, config, form.get("passphrase"));
      if (access !== true) {
        ctx.log.info("submissions.refused", { reason: access });
        return backToPage(ctx, { error: access, url: given.slice(0, 2048) });
      }
      const link = submittedLink(given);
      if (link === null) return backToPage(ctx, { error: "url", url: given.slice(0, 2048) });
      const note = (form.get("note") ?? "").trim();
      if (note.length > MAX_NOTE_CHARS) return new Response(null, { status: 400 });
      const at = ctx.now();
      const { created, entry } = await ctx.entries.propose({
        key: link.url,
        url: link.url,
        title: link.url,
        publishedAt: null,
        tags: [],
        facts: { note: note === "" ? null : note, submitter: ctx.identity },
        origin: { name: link.host, icon: null },
        figure: null,
      });
      if (created) {
        await remember(ctx.state, { key: link.url, at, entryId: entry.id }, config.recentLimit);
      }
      ctx.log.info("submissions.submitted", { entry: entry.id, created });
      return backToPage(ctx, { url: link.url }, rowAnchor(entry.id));
    },
  };
}

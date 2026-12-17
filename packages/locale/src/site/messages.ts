export interface SiteMessages {
  readonly "site.name": string;
  readonly "site.tagline": string;
  readonly "site.nav.timeline": string;
  readonly "site.nav.label": string;
  readonly "site.skipLink": string;
  readonly "site.timeline.empty": string;
  readonly "site.timeline.loadMore": string;
  readonly "site.timeline.newest": string;
  readonly "site.timeline.filterLabel": string;
  readonly "site.timeline.all": string;
  readonly "site.timeline.today": string;
  readonly "site.timeline.yesterday": string;
  readonly "site.timeline.hero": string;
  readonly "site.timeline.readPoints": string;
  readonly "site.pulse.value": string;
  readonly "site.pulse.rising": string;
  readonly "site.pulse.steady": string;
  readonly "site.pulse.falling": string;
  readonly "site.pulse.single": string;
  readonly "site.pulse.empty": string;
  readonly "site.entry.back": string;
  readonly "site.entry.summary": string;
  readonly "site.entry.points": string;
  readonly "site.entry.discussion": string;
  readonly "site.entry.readOriginal": string;
  readonly "site.entry.openDiscussion": string;
  readonly "site.entry.published": string;
  readonly "site.entry.why": string;
  readonly "site.entry.tier": string;
  readonly "site.entry.notification": string;
  readonly "site.entry.sentAt": string;
  readonly "site.entry.promotedBy": string;
  readonly "site.notify.sent": string;
  readonly "site.notify.dryRun": string;
  readonly "site.notify.waiting": string;
  readonly "site.notify.belowFloor": string;
  readonly "site.notify.none": string;
  readonly "site.tier.1": string;
  readonly "site.tier.2": string;
  readonly "site.tier.3": string;
  readonly "site.status.heading": string;
  readonly "site.status.allHealthy": string;
  readonly "site.status.stage.poll": string;
  readonly "site.status.stage.read": string;
  readonly "site.status.stage.deliver": string;
  readonly "site.status.stage.digest": string;
  readonly "site.status.failingSince": string;
  readonly "site.status.errorCode": string;
  // A digest's archive with no issue out yet.
  readonly "site.digest.empty": string;
  // The link from an issue back to its digest's archive; `{title}` is the digest's name.
  readonly "site.digest.past": string;
  // The accessible name of the links under a paragraph of an issue.
  readonly "site.digest.refs": string;
  // What a daily archive is and when it closes: `{time}` is the closing time of day.
  readonly "site.digest.cadence.day": string;
  // The same for a weekly archive: `{weekday}` is the closing day's name.
  readonly "site.digest.cadence.week": string;
  // The span of time an issue covers: `{start}` and `{end}` are formatted moments.
  readonly "site.digest.window": string;
  // The days a weekly issue covers: `{start}` and `{end}` are formatted days.
  readonly "site.digest.range": string;
  readonly "site.error.notFound": string;
  readonly "site.error.generic": string;
}

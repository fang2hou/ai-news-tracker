export interface CardMessages {
  readonly "card.points": string;
  readonly "card.details": string;
  // The label that opens a model's reading of one point, punctuation included.
  readonly "card.insight": string;
  // The heading over what the comment thread says.
  readonly "card.comments": string;
  // Above a new message that replaces one already posted about the same entry.
  readonly "card.updated": string;
  // `{name}` sent the entry in.
  readonly "card.submittedBy": string;
  // A discussion of a piece published on `{site}`, a host name.
  readonly "card.articleOn": string;
  // Buttons: the original, and the comment thread.
  readonly "card.source": string;
  readonly "card.thread": string;
  // The button under a digest issue that opens the issue's page on the site.
  readonly "card.readIssue": string;
}

export interface CardMessages {
  readonly "card.summary": string;
  readonly "card.points": string;
  readonly "card.discussion": string;
  readonly "card.quote": string;
  readonly "card.readOriginal": string;
  readonly "card.openDiscussion": string;
  readonly "card.publishedAt": string;
  readonly "card.updatedAt": string;
  readonly "card.attribution": string;
  readonly "card.via": string;
  readonly "card.details": string;
  // The label that opens a model's reading of one point, punctuation included.
  readonly "card.insight": string;
  // The heading over what the comment thread says.
  readonly "card.comments": string;
  // `{name}` sent the entry in.
  readonly "card.submittedBy": string;
  // A discussion of a piece published on `{site}`, a host name.
  readonly "card.articleOn": string;
  // Buttons: the original, and the comment thread.
  readonly "card.source": string;
  readonly "card.thread": string;
}

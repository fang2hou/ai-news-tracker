// One release as a page shows it.
export interface Release {
  // The release's identity within its surface: its version on a versioned page, the entry's
  // anchor on a dated page, its label otherwise. Never derived from the notes.
  readonly marker: string;
  readonly label: string;
  // The product surface the page files it under (a `##` heading), or null.
  readonly surface: string | null;
  readonly version: string | null;
  // Midnight UTC of the release date the page gives, or null.
  readonly publishedAt: number | null;
  readonly notes: string;
}

/**
 * How releases on a page are told apart in time, which decides what "new" means:
 * - `version`: by stable version number, so a re-ordered page or an edited label changes nothing.
 * - `date`: by release date, with the anchors seen in a trailing window of recent dates.
 * - `position`: by order on the page, newest first.
 */
export type Ordering = "version" | "date" | "position";

export interface Parser {
  readonly ordering: Ordering;
  parse(text: string): readonly Release[];
}

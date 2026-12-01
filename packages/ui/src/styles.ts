import { base } from "./styles/base.ts";
import { components } from "./styles/components.ts";
import { entry } from "./styles/entry.ts";
import { pages } from "./styles/pages.ts";
import { shell } from "./styles/shell.ts";
import { timeline } from "./styles/timeline.ts";

// Served by the site as one static asset under a content hash, so it can be cached for a year.
export const stylesheet = `${base}${shell}${components}${timeline}${entry}${pages}`;

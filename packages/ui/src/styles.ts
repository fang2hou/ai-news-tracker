import { base } from "./styles/base.ts";
import { components } from "./styles/components.ts";
import { entry } from "./styles/entry.ts";
import { issue } from "./styles/issue.ts";
import { motion } from "./styles/motion.ts";
import { pages } from "./styles/pages.ts";
import { shell } from "./styles/shell.ts";
import { submit } from "./styles/submit.ts";
import { tables } from "./styles/tables.ts";
import { timeline } from "./styles/timeline.ts";

// Served by the site as one static asset under a content hash, so it can be cached for a year.
export const stylesheet = `${base}${shell}${components}${timeline}${entry}${issue}${tables}${pages}${submit}${motion}`;

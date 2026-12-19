// A digest's issue page and its archive of past issues.
export const issue = `.issue-head, .issue-body { max-width: 46rem; }
.issue-head { margin-top: 2.5rem; }
.issue-title { font-size: 2.5rem; font-weight: 800; line-height: 3.5rem; }
.issue-lede { margin-top: 1.25rem; font-size: 1.25rem; line-height: 2.25rem; }
.issue-section { margin-top: 3rem; }
.issue-section h3 { color: var(--deep); font-size: 1.375rem; font-weight: 800; line-height: 2.125rem; }
.issue-text { margin-top: 0.875rem; font-size: 1.0625rem; line-height: 2rem; }
.issue-refs { display: flex; flex-wrap: wrap; gap: 0.5rem; margin: 0.875rem 0 0; padding: 0; list-style: none; }
.issue-ref { display: inline-flex; align-items: center; min-height: 2rem; padding: 0.25rem 0.875rem; border-radius: 999px; box-shadow: inset 0 0 0 1px var(--line); color: var(--muted); font-size: 0.8125rem; line-height: 1.25rem; text-decoration: none; }
.issue-ref:hover { background: var(--wash); color: var(--ink); }
.issue .pager { max-width: 46rem; margin-top: 3.5rem; }

.edge-title + .issue-list { margin-top: 2.25rem; }
.issue-row { grid-template-columns: 11rem minmax(0, 1fr); align-items: baseline; }
.issue-row:not(:has(.row-time)) { grid-template-columns: minmax(0, 1fr); }

@media (max-width: 720px) {
  .edge-title + .issue-list { margin-top: 2rem; }
  .issue-head { margin-top: 1.75rem; }
  .issue-title { font-size: 1.75rem; line-height: 2.5rem; }
  .issue-lede { font-size: 1.0625rem; line-height: 1.875rem; }
  .issue-section { margin-top: 2.25rem; }
  .issue-section h3 { font-size: 1.1875rem; line-height: 1.875rem; }
  .issue-text { font-size: 1rem; line-height: 1.875rem; }
  .issue-row { grid-template-columns: minmax(0, 1fr); grid-template-areas: "time" "text"; }
  .issue-row .row-time { text-align: left; }
  .issue-row:not(:has(.row-time)) { grid-template-areas: "text"; }
  .issue-row:not(:has(.row-time)) .row-text { margin-top: 0; }
}
`;

// The page head, the status page and the error page.
export const pages = `
.page-head { margin-bottom: 2rem; }
.page-head h1 { font-size: clamp(2.25rem, 6vw, 3.5rem); font-weight: 600; letter-spacing: -0.02em; }
.lede { margin-top: 0.75rem; color: var(--muted); font-size: 1.125rem; }

.status-ok { display: flex; align-items: center; gap: 0.875rem; padding: 1.5rem; background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius); font-size: 1.125rem; }
.status-ok::before { content: ""; width: 0.75rem; height: 0.75rem; border-radius: 50%; background: var(--gold); box-shadow: 0 0 0 4px var(--highlight-line); flex: none; }
.incidents { list-style: none; margin: 0; padding: 0; display: grid; gap: 1.25rem; }
.incident-source { padding: 1.5rem; background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius); }
.incident-source h2 { font-size: 1.25rem; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-weight: 500; }
.incident-source ul { list-style: none; margin: 0.75rem 0 0; padding: 0; }
.incident { display: flex; flex-wrap: wrap; gap: 0.25rem 1.25rem; padding: 0.75rem 0; border-top: 1px solid var(--line); }
.incident-stage { font-weight: 600; min-width: 6rem; }
.incident-since { color: var(--muted); }
code { margin: 0 0.1em; padding: 0.0625em 0.3em; border-radius: 0.375em; background: var(--wash); font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.875em; font-weight: 500; font-variant-ligatures: none; line-height: 1; overflow-wrap: anywhere; -webkit-box-decoration-break: clone; box-decoration-break: clone; }
.hero code, .on-gold code { background: rgba(104, 82, 24, 0.14); box-shadow: inset 0 0 0 1px rgba(104, 82, 24, 0.22); }

.error-page { max-width: 40rem; padding: 2rem 0; }
.error-page h1 { font-size: clamp(1.75rem, 5vw, 2.5rem); }
.error-page p { margin-top: 1.5rem; }
`;

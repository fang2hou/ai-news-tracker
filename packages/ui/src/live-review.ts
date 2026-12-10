// A visible submission page updates its pending rows without replacing the form or other rows.
export const liveReviewScript = `(() => {
  const pending = () => [...document.querySelectorAll(".recent-row[data-review-state]")];
  let timer = null;
  let request = null;
  let stopped = false;
  let expired = false;
  let failures = 0;
  const started = Date.now();
  const schedule = (delay) => {
    clearTimeout(timer);
    if (!stopped && document.visibilityState !== "hidden" && pending().length > 0) {
      timer = setTimeout(refresh, delay);
    }
  };
  const expire = () => {
    expired = true;
    stopped = true;
    const form = document.querySelector('.form-card[data-auth-required]');
    const notice = form?.querySelector('[data-session-expired]');
    if (notice) notice.hidden = false;
    const submit = form?.querySelector('.post-form .pill-primary');
    if (submit) submit.disabled = true;
  };
  const apply = (parsed) => {
    for (const row of pending()) {
      const next = parsed.getElementById(row.id);
      if (!next) {
        if (row.contains(document.activeElement)) {
          row.removeAttribute("data-review-state");
          row.addEventListener("focusout", (event) => {
            if (!row.contains(event.relatedTarget)) row.remove();
          });
        } else row.remove();
        continue;
      }
      if (!next.classList.contains("recent-row")) continue;
      const state = next.getAttribute("data-review-state");
      if (state !== null && state !== "queued" && state !== "reading") continue;
      if (state === row.getAttribute("data-review-state")) continue;
      const oldStatus = row.querySelector(".status");
      const nextStatus = next.querySelector(".status");
      const oldTitle = row.querySelector(".recent-title");
      const nextTitle = next.querySelector(".recent-title");
      if (!oldStatus || !nextStatus || !oldTitle || !nextTitle) continue;
      if (state === null && !nextStatus.matches(".status-published, .status-declined")) continue;
      const selection = document.getSelection();
      if (selection && !selection.isCollapsed && oldStatus.contains(selection.anchorNode)) continue;
      const open = oldStatus.querySelector("details")?.open === true;
      const dismissed = oldStatus.classList.contains("dismissed");
      const focused = oldStatus.contains(document.activeElement);
      const replacement = document.importNode(nextStatus, true);
      const disclosure = replacement.querySelector("details");
      if (disclosure) disclosure.open = open;
      if (oldStatus.classList.contains("above")) replacement.classList.add("above");
      const oldCard = oldStatus.querySelector(".status-card");
      const nextCard = replacement.querySelector(".status-card");
      const maxHeight = oldCard?.style.getPropertyValue("--status-max-height");
      if (nextCard && maxHeight) nextCard.style.setProperty("--status-max-height", maxHeight);
      oldTitle.replaceWith(document.importNode(nextTitle, true));
      oldStatus.replaceWith(replacement);
      if (state === null) row.removeAttribute("data-review-state");
      else row.setAttribute("data-review-state", state);
      if (focused) replacement.querySelector("summary")?.focus({ preventScroll: true });
      if (dismissed) replacement.classList.add("dismissed");
      replacement.dispatchEvent(new Event("tracker:status-update", { bubbles: true }));
    }
  };
  async function refresh() {
    if (stopped || request || document.visibilityState === "hidden" || pending().length === 0) return;
    const controller = new AbortController();
    request = controller;
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      const url = new URL(location.href);
      url.hash = "";
      url.searchParams.set("_status", String(Date.now()));
      const response = await fetch(url.href, {
        headers: { Accept: "text/html" },
        cache: "no-store",
        credentials: "same-origin",
        redirect: "manual",
        signal: controller.signal,
      });
      if (response.type === "opaqueredirect" || response.status === 401 || response.status === 403) {
        expire();
        return;
      }
      if (!response.ok || response.redirected || !response.headers.get("content-type")?.includes("text/html")) throw new Error("status unavailable");
      const parsed = new DOMParser().parseFromString(await response.text(), "text/html");
      if (!parsed.querySelector(".submit-page")) throw new Error("not a submission page");
      if (stopped || document.visibilityState === "hidden") return;
      const protectedForm = document.querySelector('.form-card[data-auth-required]');
      if (protectedForm && !parsed.querySelector('.form-card[data-auth-required] .post-form')) {
        expire();
        return;
      }
      apply(parsed);
      failures = 0;
    } catch {
      if (document.visibilityState !== "hidden") failures += 1;
    } finally {
      clearTimeout(timeout);
      request = null;
      const delay = failures > 0 ? Math.min(60000, 5000 * 2 ** Math.min(failures, 4)) : Date.now() - started < 120000 ? 5000 : 30000;
      schedule(delay);
    }
  }
  const start = () => {
    if (pending().length === 0) return;
    document.addEventListener("visibilitychange", () => {
      clearTimeout(timer);
      if (document.visibilityState === "hidden") request?.abort();
      else schedule(0);
    });
    addEventListener("pagehide", () => { stopped = true; clearTimeout(timer); request?.abort(); });
    addEventListener("pageshow", (event) => { if (event.persisted && !expired) { stopped = false; schedule(0); } });
    schedule(5000);
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
`;

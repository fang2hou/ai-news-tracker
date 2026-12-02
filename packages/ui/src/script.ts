// The one script the pages load, from the head and before the first paint, so it can mark how a
// page was reached before anything moves. Everything it adds is progressive: without it, pages
// keep the system scroll bar, lists scroll without edge fades, an opened trend story toggles
// from its summary alone, copy buttons stay hidden and every line draws when the page opens.
//
// - A page reached through a view transition skips its own entrance, which the transition
//   plays instead.
// - On a narrow screen, the reasons on an entry page start closed. The script closes them as
//   the parser inserts them, before they are first drawn; on a wide screen they stay open and
//   their heading is not a control.
// - Choosing a timeline filter keeps the page where it was, so the filters stay under the
//   pointer and only the list changes.
// - The page scroll indicator replaces the system bar: it shows while the page scrolls and
//   fades 900 ms after it stops.
// - A list marked `data-edges` fades each edge that has more to scroll to.
// - A click anywhere on a trend row that is not a link or a button opens or closes its story.
export const script = `(() => {
  const root = document.documentElement;
  root.classList.add("page-scroll-ready");
  const narrow = matchMedia("(max-width: 720px)");
  const folding = new MutationObserver(() => {
    const why = document.querySelector("details.why");
    if (!why) return;
    folding.disconnect();
    if (narrow.matches) why.open = false;
  });
  folding.observe(root, { childList: true, subtree: true });
  document.addEventListener("click", (event) => {
    const summary = event.target instanceof Element && event.target.closest("details.why > summary");
    if (summary && !narrow.matches) event.preventDefault();
  });
  const KEEP = "tracker:keep-scroll";
  let kept = null;
  try {
    kept = JSON.parse(sessionStorage.getItem(KEEP) || "null");
    sessionStorage.removeItem(KEEP);
  } catch {}
  const keep = () => {
    if (kept && kept.path === location.pathname && scrollY !== kept.y) scrollTo(0, kept.y);
  };
  addEventListener("pagereveal", (event) => {
    if (event.viewTransition) root.classList.add("revealed");
    keep();
  });
  document.addEventListener("click", (event) => {
    const filter = event.target instanceof Element && event.target.closest("a.filter");
    if (!filter || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    try {
      sessionStorage.setItem(KEEP, JSON.stringify({ path: new URL(filter.href).pathname, y: scrollY }));
    } catch {}
  });

  function scrollIndicator() {
    const thumb = document.createElement("div");
    thumb.className = "page-scroll";
    thumb.setAttribute("aria-hidden", "true");
    document.body.append(thumb);
    let idle = 0;
    const place = () => {
      const view = innerHeight;
      const total = root.scrollHeight;
      if (total <= view + 1) {
        thumb.classList.remove("shown");
        return false;
      }
      const inset = 8;
      const track = view - 2 * inset;
      const size = Math.max(32, (track * view) / total);
      const at = inset + ((track - size) * scrollY) / (total - view);
      thumb.style.height = size + "px";
      thumb.style.transform = "translateY(" + at + "px)";
      return true;
    };
    addEventListener("scroll", () => {
      if (!place()) return;
      thumb.classList.add("shown");
      clearTimeout(idle);
      idle = setTimeout(() => thumb.classList.remove("shown"), 900);
    }, { passive: true });
    addEventListener("resize", place, { passive: true });
  }

  function edges(list) {
    const frame = list.parentElement;
    if (!frame) return;
    const update = () => {
      const across = list.scrollWidth > list.clientWidth + 1;
      const start = across ? list.scrollLeft : list.scrollTop;
      const room = across
        ? list.scrollWidth - list.clientWidth - list.scrollLeft
        : list.scrollHeight - list.clientHeight - list.scrollTop;
      frame.classList.toggle("across", across);
      frame.classList.toggle("more-before", start > 1);
      frame.classList.toggle("more-after", room > 1);
    };
    list.addEventListener("scroll", update, { passive: true });
    if ("ResizeObserver" in window) {
      const observer = new ResizeObserver(update);
      observer.observe(list);
      for (const item of list.children) observer.observe(item);
    }
    update();
  }

  function rows() {
    document.addEventListener("click", (event) => {
      const target = event.target;
      if (!(target instanceof Element) || target.closest("a, button, summary, .story-actions")) return;
      const row = target.closest("tr");
      const story = row && row.querySelector("details.story");
      if (!story || String(getSelection() || "") !== "") return;
      story.open = !story.open;
    });
  }

  function copyButtons() {
    for (const button of document.querySelectorAll("button[data-copy]")) {
      const target = document.getElementById(button.dataset.copy || "");
      if (target === null || !navigator.clipboard) continue;
      const label = button.textContent;
      button.hidden = false;
      button.addEventListener("click", () => {
        navigator.clipboard.writeText(target.textContent || "").then(() => {
          button.textContent = button.dataset.done || label;
          button.classList.add("copied");
          setTimeout(() => {
            button.textContent = label;
            button.classList.remove("copied");
          }, 2000);
        }, () => undefined);
      });
    }
  }

  function sparklines() {
    if (!("IntersectionObserver" in window)) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        observer.unobserve(entry.target);
        entry.target.classList.remove("spark-wait");
      }
    });
    for (const line of document.querySelectorAll(".sparkline")) {
      const box = line.getBoundingClientRect();
      if (box.bottom > 0 && box.top < innerHeight) continue;
      line.classList.add("spark-wait");
      observer.observe(line);
    }
  }

  function start() {
    folding.disconnect();
    keep();
    kept = null;
    scrollIndicator();
    for (const list of document.querySelectorAll("[data-edges]")) edges(list);
    rows();
    copyButtons();
    sparklines();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
`;

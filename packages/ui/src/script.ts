import { liveReviewScript } from "./live-review.ts";

// The one script the pages load, from the head and before the first paint, so it can mark how a
// page was reached before anything moves. Everything it adds is progressive: without it, pages
// keep the system scroll bar, the header and the filters keep a plain backdrop, filters load
// their page, lists scroll without edge fades, an opened trend story toggles from its summary
// alone, copy buttons stay hidden and every line draws when the page opens.
//
// - A page reached through a view transition skips its own entrance, which the transition
//   plays instead.
// - On a narrow screen, the reasons on an entry page start closed. The script closes them as
//   the parser inserts them, before they are first drawn; on a wide screen they stay open and
//   their heading is not a control.
// - Once the page scrolls, the sticky header shows its hairline, and the timeline filters show
//   theirs once they leave their place and stick under it. Where the header's first row has room
//   for the filters beside the brand and the navigation, sticking merges them into that row and
//   leaving their place again puts them back, a little past the edge so a reader resting on it
//   does not flip them. The room is measured when the page is revealed, once the parser has
//   passed the filters, and again when it starts, resizes or the filters, the brand or the
//   navigation change size as fonts load, never while it scrolls. The move is animated only
//   once the page has scrolled, so a page restored down the list shows them in place at once,
//   in its first snapshot.
// - Choosing a timeline filter fetches its page and swaps only the list, in a same-document
//   view transition, so the hero, the panel and the scroll position stay; a reader who was down
//   the list lands at its top. When the new list is too short for that, the filters move, and
//   the switch moves them as one piece. Any surprise in the answer loads the page normally
//   instead. A newer choice, a step through history or leaving the page cancels the switch in
//   flight, and only the newest switch may change the page, its address or its transition
//   marks. A page restored from the back-forward cache with a step through history cut short,
//   or any step through history to another address, whatever its state, shows the list for its
//   address; a step that changes only the fragment fetches nothing.
// - A title followed from a list into its entry, or back, glides between the two places. The
//   leaving page names the title and leaves a short-lived note for browsers that cannot say
//   where a page was reached from; the arriving page names its own title from that note.
// - The page scroll indicator replaces the system bar: it shows while the page scrolls and
//   fades 900 ms after it stops.
// - A list marked `data-edges` fades each edge that has more to scroll to.
// - A click anywhere on a trend row that is not a link or a button opens or closes its story.
export const script = `(() => {
  const root = document.documentElement;
  root.classList.add("page-scroll-ready");
  const narrow = matchMedia("(max-width: 720px)");
  const still = matchMedia("(prefers-reduced-motion: reduce)");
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

  const ENTRY = "tracker:vt-entry";
  const tagged = new Set();
  const untag = () => {
    for (const title of tagged) title.classList.remove("vt-entry-title");
    tagged.clear();
  };
  const tag = (title, transition) => {
    title.classList.add("vt-entry-title");
    tagged.add(title);
    transition.finished.finally(untag);
  };
  const entryOf = (url) => {
    try {
      const parts = new URL(url, location.href).pathname.split("/");
      const id = parts[parts.length - 1];
      return parts[parts.length - 2] === "e" && /^[0-9a-f]{64}$/.test(id) ? id : null;
    } catch {
      return null;
    }
  };
  const inView = (element) => {
    const box = element.getBoundingClientRect();
    return box.bottom > 0 && box.top < innerHeight;
  };
  const listedTitle = (id) => {
    const tail = '[href$="/e/' + id + '"]';
    const row = document.querySelector("a.row-link" + tail);
    if (row) return row.closest(".row-title");
    if (document.querySelector(".hero a.read-inside" + tail)) return document.querySelector(".hero .hero-title");
    const recent = document.querySelector(".recent-title a" + tail);
    return recent ? recent.closest(".recent-title") : null;
  };
  const handoff = () => {
    let note = null;
    try {
      note = JSON.parse(sessionStorage.getItem(ENTRY) || "null");
      sessionStorage.removeItem(ENTRY);
    } catch {}
    if (!note || typeof note.id !== "string" || typeof note.at !== "number") return null;
    if (!(Date.now() - note.at < 5000)) return null;
    const activation = typeof navigation === "object" && navigation ? navigation.activation : null;
    const from = activation && activation.from ? activation.from.url : null;
    if (from && entryOf(from) !== (entryOf(location.href) === null ? note.id : null)) return null;
    return note.id;
  };
  addEventListener("pageswap", (event) => {
    const transition = event.viewTransition;
    const target = event.activation && event.activation.entry ? event.activation.entry.url : null;
    if (!transition || !target || still.matches) return;
    const here = entryOf(location.href);
    const there = entryOf(target);
    const id = here === null ? there : there === null ? here : null;
    if (id === null) return;
    const title = here === null ? listedTitle(id) : document.querySelector("h1.entry-title");
    if (!title || !inView(title)) return;
    tag(title, transition);
    try {
      sessionStorage.setItem(ENTRY, JSON.stringify({ id, at: Date.now() }));
    } catch {}
  });
  addEventListener("pagereveal", (event) => {
    const transition = event.viewTransition;
    if (transition) root.classList.add("revealed");
    if (parsed()) remeasure();
    const id = handoff();
    if (!transition || id === null || still.matches) return;
    const here = entryOf(location.href);
    const title = here === null ? listedTitle(id) : here === id ? document.querySelector("h1.entry-title") : null;
    if (title && inView(title)) tag(title, transition);
  });

  const headerBottom = () => {
    const header = document.querySelector(".site-header");
    return header ? header.getBoundingClientRect().bottom : 0;
  };
  const restingTop = (bar) =>
    bar.parentElement.getBoundingClientRect().top + (parseFloat(getComputedStyle(bar).marginTop) || 0);
  // Whether the filters can be measured: the parser is done, or has passed them. A step back can
  // reveal a page still loading, scrolled down the list already, and its first snapshot must show
  // them where they belong.
  const parsed = () => {
    const bar = document.querySelector(".filters");
    return document.readyState !== "loading" || !bar || Boolean(bar.nextElementSibling);
  };
  const MERGE_GAP = 24;
  const MERGE_HOLD = 12;
  let room = false;
  let dockGeneration = 0;
  let mergeX = null;
  let mergeY = null;
  const holdDock = (bar) => {
    if (!root.classList.contains("chrome-ready") || still.matches) return;
    const generation = ++dockGeneration;
    const links = [...bar.querySelectorAll(".filter")];
    const canMeasure = links.every((link) => typeof link.getAnimations === "function");
    bar.classList.toggle("instant", !canMeasure);
    bar.classList.add("moving");
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (generation !== dockGeneration) return;
      const animations = canMeasure ? links.flatMap((link) => link.getAnimations()) : [];
      Promise.allSettled(animations.map((animation) => animation.finished)).then(() => {
        if (generation !== dockGeneration) return;
        bar.classList.remove("moving", "instant");
      });
    }));
  };
  const measure = () => {
    const bar = document.querySelector(".filters");
    const list = bar && bar.querySelector("ul");
    const header = document.querySelector(".site-header");
    const brand = document.querySelector(".brand");
    const first = list && list.firstElementChild;
    const last = list && list.lastElementChild;
    room = false;
    if (!first || !last || !header || !brand) return;
    const head = header.getBoundingClientRect();
    const nav = narrow.matches ? null : document.querySelector(".site-nav");
    const wrap = header.querySelector(".wrap") || header;
    const end = nav ? nav.getBoundingClientRect().left - MERGE_GAP : wrap.getBoundingClientRect().right;
    const start = first.getBoundingClientRect();
    const finish = last.getBoundingClientRect();
    if (Math.abs(finish.top - start.top) > 1) return;
    if (end - (finish.right - start.left) < brand.getBoundingClientRect().right + MERGE_GAP) return;
    // Only the links move, so their list items stay at their layout positions during measurement.
    const box = bar.getBoundingClientRect();
    const x = end - finish.right;
    const y = (head.top + head.bottom) / 2 - (head.bottom + (start.top + start.bottom) / 2 - box.top);
    const nextX = Math.round(x);
    const nextY = Math.round(y);
    if (bar.classList.contains("merged") && (nextX !== mergeX || nextY !== mergeY)) holdDock(bar);
    mergeX = nextX;
    mergeY = nextY;
    bar.style.setProperty("--merge-x", nextX + "px");
    bar.style.setProperty("--merge-y", nextY + "px");
    room = true;
  };
  const chrome = () => {
    root.classList.toggle("scrolled", scrollY > 8);
    const bar = document.querySelector(".filters");
    if (!bar || !bar.parentElement) return;
    const top = headerBottom();
    const rest = restingTop(bar);
    bar.classList.toggle("stuck", rest < top - 0.5);
    const wasMerged = bar.classList.contains("merged");
    const merged = room && rest < (wasMerged ? top + MERGE_HOLD : top - 0.5);
    if (merged !== wasMerged) holdDock(bar);
    bar.classList.toggle("merged", merged);
  };
  const remeasure = () => {
    measure();
    chrome();
  };
  let framed = false;
  addEventListener("scroll", () => {
    if (framed) return;
    framed = true;
    requestAnimationFrame(() => {
      framed = false;
      chrome();
      requestAnimationFrame(() => root.classList.add("chrome-ready"));
    });
  }, { passive: true });
  addEventListener("resize", remeasure, { passive: true });

  let request = 0;
  let loading = null;
  let busy = 0;
  let switching = null;
  const unhashed = (href) => href.split("#")[0];
  let shown = unhashed(location.href);
  const cancel = () => {
    request += 1;
    if (loading) loading.abort();
    loading = null;
    clearTimeout(busy);
    const body = document.querySelector(".stream-body");
    if (body) body.removeAttribute("aria-busy");
  };
  const unmark = () => {
    switching = null;
    root.classList.remove("vt-filter", "vt-filter-move");
    root.style.removeProperty("--vt-clip");
  };
  addEventListener("pagehide", () => {
    cancel();
    unmark();
  });
  addEventListener("pageshow", (event) => {
    if (!event.persisted) return;
    untag();
    cancel();
    unmark();
    if (document.querySelector(".stream-body") && shown !== unhashed(location.href)) load(location.href, false);
  });
  const timelinePath = () => {
    const first = document.querySelector(".filters a.filter");
    return first ? new URL(first.href, location.href).pathname : null;
  };
  const onTimeline = (url) => url.origin === location.origin && url.pathname === timelinePath();
  const settle = (bar) => {
    const stream = bar.parentElement;
    const top = headerBottom();
    const rest = restingTop(bar);
    const merged = bar.classList.contains("merged");
    const target = merged ? top - bar.getBoundingClientRect().height : top;
    if (rest < target) scrollTo(0, scrollY + rest - target);
    chrome();
    const body = stream.querySelector(".stream-body");
    if (!body || !root.classList.contains("vt-filter")) return;
    const box = body.getBoundingClientRect();
    const visibleTop = bar.classList.contains("stuck") && !merged ? Math.max(top, bar.getBoundingClientRect().bottom) : top;
    const nav = narrow.matches ? document.querySelector(".site-nav") : null;
    const visibleBottom = nav ? nav.getBoundingClientRect().top : innerHeight;
    root.style.setProperty("--vt-clip", Math.max(0, visibleTop - box.top) + "px -100vw " + (box.bottom - visibleBottom) + "px");
  };
  // A step through history can still owe the browser a scroll it restores as soon as the page is
  // tall enough, which a longer list makes it. The reader stays where the switch began instead.
  const held = (run) => {
    const y = scrollY;
    const result = run();
    if (scrollY !== y) scrollTo(0, y);
    return result;
  };
  // Whether swapping in this list moves the filters on screen. The swap lands a reader who was
  // down the list at its top, the filters staying where they are; a new list too short to scroll
  // that far stops the page higher, which moves them unless they still stick, or stay merged, in
  // the same place. The new list is laid out hidden for a moment to find its height.
  const moves = (nextBody) => {
    const bar = document.querySelector(".filters");
    const body = document.querySelector(".stream-body");
    if (!bar || !bar.parentElement || !body) return false;
    const top = headerBottom();
    const rest = restingTop(bar);
    const merged = bar.classList.contains("merged");
    const target = merged ? top - bar.getBoundingClientRect().height : top;
    const wanted = rest < target ? scrollY + rest - target : scrollY;
    const height = root.scrollHeight - body.getBoundingClientRect().height;
    nextBody.style.visibility = "hidden";
    const reach = held(() => {
      body.after(nextBody);
      return height + nextBody.getBoundingClientRect().height - root.clientHeight;
    });
    nextBody.remove();
    nextBody.style.removeProperty("visibility");
    if (nextBody.getAttribute("style") === "") nextBody.removeAttribute("style");
    const landed = rest + scrollY - Math.min(wanted, Math.max(0, reach));
    const place = (at) => (room && at < (merged ? top + MERGE_HOLD : top - 0.5) ? -1 : Math.round(Math.max(at, top)));
    return (merged ? -1 : Math.round(Math.max(rest, top))) !== place(landed);
  };
  const swap = (next, nextBody, url, push) => {
    const links = document.querySelectorAll(".filters a.filter");
    const nextLinks = next.querySelectorAll(".filters a.filter");
    nextLinks.forEach((link, index) => {
      const mine = links[index];
      mine.setAttribute("href", link.getAttribute("href") || mine.getAttribute("href"));
      if (link.getAttribute("aria-current") === "page") mine.setAttribute("aria-current", "page");
      else mine.removeAttribute("aria-current");
    });
    held(() => document.querySelector(".stream-body").replaceWith(nextBody));
    document.title = next.title;
    for (const [selector, name] of [['link[rel="canonical"]', "href"], ['meta[property="og:url"]', "content"]]) {
      const mine = document.querySelector(selector);
      const theirs = next.querySelector(selector);
      if (mine && theirs) mine.setAttribute(name, theirs.getAttribute(name) || "");
    }
    if (push) {
      if (!history.state || !history.state.trackerFilter) history.replaceState(Object.assign({}, history.state, { trackerFilter: true }), "");
      history.pushState({ trackerFilter: true }, "", url.href);
    }
    shown = unhashed(url.href);
    root.classList.add("revealed");
    const bar = document.querySelector(".filters");
    if (bar && bar.parentElement) settle(bar);
    sparklines(nextBody);
  };
  const usable = (next) => {
    const links = next.querySelectorAll(".filters a.filter");
    return Boolean(next.querySelector(".stream-body")) &&
      links.length > 0 &&
      links.length === document.querySelectorAll(".filters a.filter").length &&
      Boolean(next.querySelector("main .top")) === Boolean(document.querySelector("main .top"));
  };
  const load = (href, push) => {
    const url = new URL(href, location.href);
    const leave = () => {
      cancel();
      unmark();
      if (push) location.assign(url.href);
      else location.replace(url.href);
    };
    if (!document.querySelector(".stream-body") || !onTimeline(url) || typeof fetch !== "function" || typeof DOMParser !== "function") {
      leave();
      return;
    }
    cancel();
    const generation = request;
    const current = () => generation === request;
    const controller = new AbortController();
    loading = controller;
    busy = setTimeout(() => {
      const body = document.querySelector(".stream-body");
      if (body && current()) body.setAttribute("aria-busy", "true");
    }, 120);
    fetch(url.href, { headers: { Accept: "text/html" }, credentials: "same-origin", signal: controller.signal })
      .then((response) => {
        const type = response.headers.get("content-type") || "";
        if (!response.ok || response.redirected || !type.includes("text/html")) throw new Error("unusable answer");
        return response.text();
      })
      .then((text) => {
        if (!current()) return;
        const next = new DOMParser().parseFromString(text, "text/html");
        if (!usable(next)) throw new Error("unusable page");
        loading = null;
        clearTimeout(busy);
        const nextBody = document.importNode(next.querySelector(".stream-body"), true);
        if (still.matches || typeof document.startViewTransition !== "function") {
          swap(next, nextBody, url, push);
          return;
        }
        root.classList.toggle("vt-filter-move", moves(nextBody));
        root.classList.add("vt-filter");
        const transition = document.startViewTransition(() => {
          if (current()) swap(next, nextBody, url, push);
        });
        switching = transition;
        transition.updateCallbackDone.catch(() => {
          if (current()) leave();
        });
        transition.finished.finally(() => {
          if (switching === transition) unmark();
        });
      })
      .catch(() => {
        if (controller.signal.aborted || !current()) return;
        leave();
      });
  };
  document.addEventListener("click", (event) => {
    const filter = event.target instanceof Element && event.target.closest("a.filter");
    if (!filter || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const url = new URL(filter.href, location.href);
    const here = url.href === location.href;
    if (here && filter.getAttribute("aria-current") === "page") {
      cancel();
      return;
    }
    load(url.href, !here);
  });
  addEventListener("popstate", () => {
    if (!document.querySelector(".stream-body")) return;
    if (shown === unhashed(location.href)) cancel();
    else load(location.href, false);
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

  function statusCards() {
    const gap = 10;
    const edge = 8;
    const place = (status, measureHidden = false) => {
      const card = status.querySelector(".status-card");
      const trigger = status.querySelector(".status-toggle > summary");
      if (!card || !trigger) return;
      const box = trigger.getBoundingClientRect();
      const nav = narrow.matches ? document.querySelector(".site-nav") : null;
      const bottom = nav ? Math.min(innerHeight, nav.getBoundingClientRect().top) : innerHeight;
      const top = Math.max(0, headerBottom());
      const offscreen = box.bottom <= top || box.top >= bottom;
      status.classList.toggle("offscreen", offscreen);
      if (offscreen) return;
      const hidden = getComputedStyle(card).display === "none";
      if (hidden && (!measureHidden || status.classList.contains("dismissed"))) return;
      if (hidden) status.classList.add("measuring");
      const width = narrow.matches ? innerWidth - box.left - edge : box.right - edge;
      card.style.setProperty("--status-max-width", Math.max(1, width) + "px");
      const height = Math.max(card.getBoundingClientRect().height, card.scrollHeight + card.offsetHeight - card.clientHeight);
      const below = Math.max(0, bottom - box.bottom - gap - edge);
      const above = Math.max(0, box.top - top - gap - edge);
      const flip = height > below && above > below;
      status.classList.toggle("above", flip);
      card.style.setProperty("--status-max-height", (flip ? above : below) + "px");
      if (hidden) status.classList.remove("measuring");
    };
    const fromEvent = (event) => {
      const status = event.target instanceof Element && event.target.closest(".status");
      if (!status || (event.relatedTarget && status.contains(event.relatedTarget))) return;
      if (event.type !== "toggle" && event.type !== "tracker:status-update") status.classList.remove("dismissed");
      place(status, event.type === "tracker:status-update");
    };
    const update = () => {
      for (const status of document.querySelectorAll(".status")) place(status);
    };
    let queued = false;
    document.addEventListener("pointerover", fromEvent);
    document.addEventListener("click", (event) => {
      const summary = event.target instanceof Element && event.target.closest("details.status-toggle > summary");
      if (summary && matchMedia("(hover: hover)").matches && event.detail > 0 && event.pointerType !== "touch" && event.pointerType !== "pen") event.preventDefault();
    });
    document.addEventListener("focusin", fromEvent);
    document.addEventListener("tracker:status-update", fromEvent);
    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      const hovered = matchMedia("(hover: hover)").matches && document.querySelector(".status:hover");
      const status = hovered || (event.target instanceof Element && event.target.closest(".status"));
      if (!status) return;
      status.classList.add("dismissed");
      const disclosure = status.querySelector(".status-toggle");
      if (disclosure) disclosure.open = false;
      event.preventDefault();
    });
    document.addEventListener("toggle", fromEvent, true);
    addEventListener("resize", update, { passive: true });
    addEventListener("scroll", () => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => { queued = false; update(); });
    }, { passive: true });
    update();
  }

  function rows() {
    document.addEventListener("click", (event) => {
      const target = event.target;
      if (!(target instanceof Element) || target.closest("a, button, summary")) return;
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

  function sparklines(scope) {
    if (!("IntersectionObserver" in window)) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        observer.unobserve(entry.target);
        entry.target.classList.remove("spark-wait");
      }
    });
    for (const line of scope.querySelectorAll(".sparkline")) {
      const box = line.getBoundingClientRect();
      if (box.bottom > 0 && box.top < innerHeight) continue;
      line.classList.add("spark-wait");
      observer.observe(line);
    }
  }

  // Each font swapped in changes what fits, before the last one has loaded.
  function sizes() {
    if ("ResizeObserver" in window) {
      const observer = new ResizeObserver(remeasure);
      for (const part of document.querySelectorAll(".filters ul, .brand, .site-nav")) observer.observe(part);
    } else if (document.fonts && typeof document.fonts.addEventListener === "function") {
      document.fonts.addEventListener("loadingdone", remeasure);
    }
  }

  function start() {
    folding.disconnect();
    remeasure();
    sizes();
    scrollIndicator();
    for (const list of document.querySelectorAll("[data-edges]")) edges(list);
    statusCards();
    rows();
    copyButtons();
    sparklines(document);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
${liveReviewScript}`;

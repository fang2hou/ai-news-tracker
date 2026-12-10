import assert from "node:assert/strict";
import { test } from "node:test";
import { Script, createContext } from "node:vm";

import { script } from "./script.ts";

// The script runs against a small stand-in for the browser: elements answer only the selectors
// a test gives them, which is enough to drive its events and watch what it changes.

const ORIGIN = "https://example.org";
const ID = "a".repeat(64);

type Box = { top: number; bottom: number; height: number };

class FakeElement {
  readonly classes = new Set<string>();
  readonly attributes = new Map<string, string>();
  readonly found = new Map<string, FakeElement | FakeElement[] | null>();
  readonly closer = new Map<string, FakeElement>();
  readonly contained = new Set<unknown>();
  contains(node: unknown): boolean {
    return node === this || this.contained.has(node);
  }
  readonly styles = new Map<string, string>();
  animations: () => readonly { finished: Promise<void> }[] = () => [];
  getAnimations(): readonly { finished: Promise<void> }[] {
    return this.animations();
  }
  parentElement: FakeElement | null = null;
  box: Box = { top: 0, bottom: 0, height: 0 };
  marginTop = "0px";
  display = "block";
  replacement: FakeElement | null = null;
  readonly classList = {
    add: (name: string) => void this.classes.add(name),
    remove: (...names: string[]) => {
      for (const name of names) this.classes.delete(name);
    },
    contains: (name: string) => this.classes.has(name),
    toggle: (name: string, on: boolean) => {
      if (on) this.classes.add(name);
      else this.classes.delete(name);
      return on;
    },
  };
  readonly style = {
    setProperty: (name: string, value: string) => void this.styles.set(name, value),
    removeProperty: (name: string) => void this.styles.delete(name),
  };

  readonly base: () => string;

  constructor(base: () => string = () => `${ORIGIN}/`) {
    this.base = base;
  }

  get href(): string {
    return new URL(this.attributes.get("href") ?? "", this.base()).href;
  }
  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }
  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }
  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }
  hasAttribute(name: string): boolean {
    return this.attributes.has(name);
  }
  getBoundingClientRect(): Box {
    return this.box;
  }
  closest(selector: string): FakeElement | null {
    return this.closer.get(selector) ?? null;
  }
  querySelector(selector: string): FakeElement | null {
    const hit = this.found.get(selector);
    return Array.isArray(hit) ? (hit[0] ?? null) : (hit ?? null);
  }
  querySelectorAll(selector: string): FakeElement[] {
    const hit = this.found.get(selector);
    return Array.isArray(hit) ? hit : hit ? [hit] : [];
  }
  // What the browser does as the element is replaced, such as restoring a scroll it owes.
  onReplace: (() => void) | null = null;
  replaceWith(node: FakeElement): void {
    this.replacement = node;
    this.onReplace?.();
  }
  append(): void {}
  // A sibling laid out for a moment, to be measured, then taken out again.
  readonly measured: { visibility: unknown; connected: boolean }[] = [];
  after(node: FakeElement): void {
    node.connected = true;
    this.measured.push({
      visibility: (node.style as Record<string, unknown>)["visibility"],
      connected: true,
    });
  }
  connected = false;
  remove(): void {
    this.connected = false;
  }
  scrollHeight = 0;
  clientHeight = 0;
  offsetHeight = 0;
  scrollTop = 0;
  open = false;
}

type Listener = (event: Record<string, unknown>) => void;

interface Page {
  readonly root: FakeElement;
  readonly document: FakeElement & { title: string };
  readonly storage: Map<string, string>;
  readonly assigned: string[];
  readonly pushed: string[];
  readonly fetched: { url: string; accept: string }[];
  readonly view: { scrollY: number; scrolledTo: number[] };
  readonly pending: Pending[];
  go(href: string): void;
  dispatch(type: string, event?: Record<string, unknown>): void;
  dispatchDocument(type: string, event: Record<string, unknown>): void;
}

type Parsed = FakeElement & { title: string };

// A view transition the test drives: its update runs, and it finishes, only when told to.
interface Pending {
  run(): void;
  finish(): void;
}

interface PageOptions {
  readonly href: string;
  readonly reduce?: boolean;
  readonly hover?: boolean;
  readonly width?: number;
  readonly storage?: Map<string, string>;
  readonly answer?: (to: string) => Promise<unknown>;
  readonly parsed?: Parsed | ((text: string) => Parsed | undefined);
  readonly transitions?: boolean | "manual";
  readonly setup?: (document: FakeElement) => void;
  // Elements a resize observer watches, and the call that reports a change to them.
  readonly resize?: { watched: unknown[]; report?: () => void };
}

function load(options: PageOptions): Page {
  const url = { href: options.href };
  const base = (): string => url.href;
  const root = new FakeElement(base);
  const document = Object.assign(new FakeElement(base), {
    title: "Timeline",
    documentElement: root,
    readyState: "complete",
    body: new FakeElement(base),
    createElement: () => new FakeElement(base),
    importNode: (node: FakeElement) => node,
    addEventListener: (type: string, listener: Listener) => {
      (documentListeners[type] ??= []).push(listener);
    },
  });
  options.setup?.(document);
  const windowListeners: Record<string, Listener[]> = {};
  const documentListeners: Record<string, Listener[]> = {};
  const storage = options.storage ?? new Map<string, string>();
  const assigned: string[] = [];
  const pushed: string[] = [];
  const fetched: { url: string; accept: string }[] = [];
  const view = { scrollY: 0, scrolledTo: [] as number[] };
  const pending: Pending[] = [];
  const history = {
    state: null as unknown,
    pushState: (state: unknown, _title: string, to: string) => {
      history.state = state;
      pushed.push(to);
      url.href = to;
    },
    replaceState: (state: unknown) => {
      history.state = state;
    },
  };
  const context = createContext({
    document,
    history,
    Element: FakeElement,
    URL,
    AbortController,
    location: {
      get href() {
        return url.href;
      },
      get origin() {
        return new URL(url.href).origin;
      },
      get pathname() {
        return new URL(url.href).pathname;
      },
      assign: (to: string) => void assigned.push(to),
      replace: (to: string) => void assigned.push(`replace ${to}`),
    },
    get scrollY() {
      return view.scrollY;
    },
    innerHeight: 800,
    innerWidth: options.width ?? 1200,
    scrollTo: (_x: number, y: number) => {
      view.scrolledTo.push(y);
      view.scrollY = y;
    },
    matchMedia: (query: string) => ({
      matches:
        (options.reduce === true && query === "(prefers-reduced-motion: reduce)") ||
        (options.hover === true && query === "(hover: hover)") ||
        ((options.width ?? 1200) <= 720 && query === "(max-width: 720px)"),
    }),
    MutationObserver: class {
      observe(): void {}
      disconnect(): void {}
    },
    sessionStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => void storage.set(key, value),
      removeItem: (key: string) => void storage.delete(key),
    },
    getComputedStyle: (element: FakeElement) => ({
      marginTop: element.marginTop,
      display: element.display,
    }),
    requestAnimationFrame: (run: () => void) => run(),
    setTimeout,
    clearTimeout,
    fetch: (to: string, init: { headers: Record<string, string> }) => {
      fetched.push({ url: to, accept: init.headers["Accept"] ?? "" });
      return options.answer?.(to) ?? Promise.reject(new Error("offline"));
    },
    DOMParser: class {
      parseFromString(text: string): unknown {
        return typeof options.parsed === "function" ? options.parsed(text) : options.parsed;
      }
    },
    addEventListener: (type: string, listener: Listener) => {
      (windowListeners[type] ??= []).push(listener);
    },
  });
  if (options.transitions === "manual") {
    Object.assign(document, {
      startViewTransition: (update: () => void) => {
        const done = Promise.withResolvers<void>();
        const end = Promise.withResolvers<void>();
        pending.push({
          run: () => {
            update();
            done.resolve();
          },
          finish: () => end.resolve(),
        });
        return { updateCallbackDone: done.promise, finished: end.promise };
      },
    });
  }
  if (options.transitions === true) {
    Object.assign(document, {
      startViewTransition: (update: () => void) => {
        assert.ok(root.classes.has("vt-filter"), "the switch is marked before it is captured");
        update();
        return { updateCallbackDone: Promise.resolve(), finished: Promise.resolve() };
      },
    });
  }
  if (options.resize !== undefined) {
    const resize: { watched: unknown[]; report?: () => void } = options.resize;
    context["ResizeObserver"] = class {
      constructor(report: () => void) {
        resize.report = report;
      }
      observe(element: unknown): void {
        resize.watched.push(element);
      }
    };
  }
  context["window"] = context;
  new Script(script).runInContext(context);
  return {
    root,
    document,
    storage,
    assigned,
    pushed,
    fetched,
    view,
    pending,
    go: (href) => {
      url.href = href;
    },
    dispatch: (type, event = {}) => {
      for (const listener of windowListeners[type] ?? []) listener(event);
    },
    dispatchDocument: (type, event) => {
      for (const listener of documentListeners[type] ?? []) listener(event);
    },
  };
}

const settled = async (): Promise<void> => {
  for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve));
};

function link(href: string, current: boolean): FakeElement {
  const element = new FakeElement();
  element.setAttribute("href", href);
  if (current) element.setAttribute("aria-current", "page");
  return element;
}

// A timeline mounted under `/news`, its filters on "All", with a hero section above the list.
function timeline(document: FakeElement, base: () => string): Record<string, FakeElement> {
  const header = new FakeElement(base);
  header.box = { top: 0, bottom: 68, height: 68 };
  const stream = new FakeElement(base);
  stream.box = { top: 600, bottom: 3000, height: 2400 };
  const bar = new FakeElement(base);
  bar.parentElement = stream;
  bar.marginTop = "-14px";
  const body = new FakeElement(base);
  stream.found.set(".stream-body", body);
  const links = [link("/news/", true), link("/news/?source=hn", false)].map((one) => {
    const bound = new FakeElement(base);
    for (const [name, value] of one.attributes) bound.setAttribute(name, value);
    bound.closer.set("a.filter", bound);
    return bound;
  });
  document.found.set(".site-header", header);
  document.found.set(".filters", bar);
  document.found.set(".filters a.filter", links);
  document.found.set(".stream-body", body);
  document.found.set("main .top", new FakeElement(base));
  return { header, stream, bar, body, all: links[0] ?? bar, hn: links[1] ?? bar };
}

function nextPage(current = "hn"): Parsed {
  const next = Object.assign(new FakeElement(), { title: `${current} · News` });
  next.found.set(".filters a.filter", [
    link("/news/", current === "all"),
    link("/news/?source=hn", current === "hn"),
  ]);
  next.found.set(".stream-body", new FakeElement());
  next.found.set("main .top", new FakeElement());
  return next;
}

interface Answer {
  readonly redirected?: boolean;
  readonly type?: string;
}

const response = (to: string, init: Answer = {}) => ({
  ok: true,
  redirected: init.redirected ?? false,
  headers: { get: () => init.type ?? "text/html; charset=utf-8" },
  text: () => Promise.resolve(to),
});

const html =
  (init: Answer = {}) =>
  (to: string) =>
    Promise.resolve(response(to, init));

// Answers that wait until the test opens them, one per address.
function gate() {
  const waiting = new Map<string, (value: unknown) => void>();
  return {
    answer: (to: string) =>
      new Promise((resolve) => {
        waiting.set(to, resolve);
      }),
    open: (to: string, init: Answer = {}) => waiting.get(to)?.(response(to, init)),
  };
}

function click(target: FakeElement, init: Record<string, unknown> = {}) {
  const event = { target, button: 0, defaultPrevented: false, prevented: false, ...init };
  return Object.assign(event, {
    preventDefault: () => {
      event.prevented = true;
    },
  });
}

test("the script parses as one classic script", () => {
  assert.doesNotThrow(() => new Script(script));
  assert.doesNotMatch(script, /innerHTML|eval\(|new Function/u);
});

test("a filter swaps only the list in a view transition, under the mounted path", async () => {
  let parts: Record<string, FakeElement> = {};
  const next = nextPage();
  const page = load({
    href: `${ORIGIN}/news/`,
    answer: html(),
    parsed: next,
    transitions: true,
    setup: (document) => {
      parts = timeline(document, () => `${ORIGIN}/news/`);
    },
  });
  const event = click(parts["hn"] ?? assert.fail());
  page.dispatchDocument("click", event);
  assert.equal(event.prevented, true);
  await settled();
  assert.deepEqual(page.fetched, [{ url: `${ORIGIN}/news/?source=hn`, accept: "text/html" }]);
  assert.equal(parts["hn"]?.getAttribute("aria-current"), "page");
  assert.equal(parts["all"]?.getAttribute("aria-current"), null);
  assert.equal(parts["body"]?.replacement, next.querySelector(".stream-body"));
  assert.equal(page.document.title, "hn · News");
  assert.deepEqual(page.pushed, [`${ORIGIN}/news/?source=hn`]);
  assert.deepEqual(page.assigned, []);
  assert.ok(page.root.classes.has("revealed"));
  assert.ok(!page.root.classes.has("vt-filter"));
  assert.ok(!page.root.styles.has("--vt-clip"));
  assert.deepEqual(page.view.scrolledTo, [], "a reader above the list keeps their place");
});

test("a filter chosen from down the list lands at the list's top under the sticky bars", async () => {
  let parts: Record<string, FakeElement> = {};
  const page = load({
    href: `${ORIGIN}/news/`,
    answer: html(),
    parsed: nextPage(),
    reduce: true,
    setup: (document) => {
      parts = timeline(document, () => `${ORIGIN}/news/`);
    },
  });
  page.view.scrollY = 2000;
  const stream = parts["stream"] ?? assert.fail();
  stream.box = { top: -1400, bottom: 1000, height: 2400 };
  page.dispatchDocument("click", click(parts["hn"] ?? assert.fail()));
  await settled();
  assert.deepEqual(page.view.scrolledTo, [2000 + (-1400 - 14) - 68]);
  assert.ok(!page.root.classes.has("vt-filter"), "reduced motion swaps without a transition");
  assert.ok(!page.root.styles.has("--vt-clip"));
});

test("a filter whose answer is redirected, not a page, or elsewhere loads normally", async () => {
  for (const answer of [html({ redirected: true }), html({ type: "application/json" })]) {
    let parts: Record<string, FakeElement> = {};
    const page = load({
      href: `${ORIGIN}/news/`,
      answer,
      parsed: nextPage(),
      setup: (document) => {
        parts = timeline(document, () => `${ORIGIN}/news/`);
      },
    });
    page.dispatchDocument("click", click(parts["hn"] ?? assert.fail()));
    await settled();
    assert.deepEqual(page.assigned, [`${ORIGIN}/news/?source=hn`]);
    assert.equal(parts["body"]?.replacement, null);
  }
  let parts: Record<string, FakeElement> = {};
  const page = load({
    href: `${ORIGIN}/news/`,
    answer: html(),
    parsed: nextPage(),
    setup: (document) => {
      parts = timeline(document, () => `${ORIGIN}/news/`);
    },
  });
  const away = parts["hn"] ?? assert.fail();
  away.setAttribute("href", "/elsewhere/?source=hn");
  page.dispatchDocument("click", click(away));
  await settled();
  assert.deepEqual(page.fetched, []);
  assert.deepEqual(page.assigned, [`${ORIGIN}/elsewhere/?source=hn`]);
});

test("the current filter and a modified click fetch nothing", async () => {
  let parts: Record<string, FakeElement> = {};
  const page = load({
    href: `${ORIGIN}/news/`,
    answer: html(),
    parsed: nextPage(),
    setup: (document) => {
      parts = timeline(document, () => `${ORIGIN}/news/`);
    },
  });
  const current = click(parts["all"] ?? assert.fail());
  page.dispatchDocument("click", current);
  const modified = click(parts["hn"] ?? assert.fail(), { metaKey: true });
  page.dispatchDocument("click", modified);
  await settled();
  assert.equal(current.prevented, true);
  assert.equal(modified.prevented, false);
  assert.deepEqual(page.fetched, []);
});

test("a step through history keeps the reader where it began when the browser restores a scroll it owed", async () => {
  for (const motion of [{ reduce: true }, { transitions: true }]) {
    let parts: Record<string, FakeElement> = {};
    const page = load({
      href: `${ORIGIN}/news/?source=hn`,
      answer: html(),
      parsed: nextPage("all"),
      ...motion,
      setup: (document) => {
        parts = timeline(document, () => `${ORIGIN}/news/`);
      },
    });
    page.view.scrollY = 357;
    const body = parts["body"] ?? assert.fail();
    body.onReplace = () => {
      page.view.scrollY = 690;
    };
    page.go(`${ORIGIN}/news/`);
    page.dispatch("popstate", { state: null });
    await settled();
    assert.equal(body.replacement !== null, true);
    assert.deepEqual(page.view.scrolledTo, [357], "the filters stay where they were");
    assert.equal(page.view.scrollY, 357);
  }
});

test("a step through history to another address swaps its list in, whatever its state, and one to the same address fetches nothing", async () => {
  let parts: Record<string, FakeElement> = {};
  const page = load({
    href: `${ORIGIN}/news/?source=hn`,
    answer: html(),
    parsed: nextPage("all"),
    setup: (document) => {
      parts = timeline(document, () => `${ORIGIN}/news/`);
    },
  });
  page.dispatch("popstate", { state: { trackerFilter: true } });
  await settled();
  assert.equal(page.fetched.length, 0);
  page.go(`${ORIGIN}/news/`);
  page.dispatch("popstate", { state: null });
  await settled();
  assert.deepEqual(
    page.fetched.map((one) => one.url),
    [`${ORIGIN}/news/`],
  );
  assert.deepEqual(page.pushed, []);
  assert.equal(parts["body"]?.replacement !== null, true);
});

test("the header and the filters show their backdrop once the page scrolls them", () => {
  let parts: Record<string, FakeElement> = {};
  const page = load({
    href: `${ORIGIN}/news/`,
    setup: (document) => {
      parts = timeline(document, () => `${ORIGIN}/news/`);
    },
  });
  const bar = parts["bar"] ?? assert.fail();
  const stream = parts["stream"] ?? assert.fail();
  assert.ok(!page.root.classes.has("scrolled"));
  assert.ok(!bar.classes.has("stuck"));
  page.view.scrollY = 600;
  stream.box = { top: 82, bottom: 2482, height: 2400 };
  page.dispatch("scroll");
  assert.ok(page.root.classes.has("scrolled"));
  assert.ok(!bar.classes.has("stuck"), "resting exactly under the header is not stuck");
  page.view.scrollY = 700;
  stream.box = { top: -18, bottom: 2382, height: 2400 };
  page.dispatch("scroll");
  assert.ok(bar.classes.has("stuck"));
  page.view.scrollY = 0;
  page.dispatch("scroll");
  assert.ok(!page.root.classes.has("scrolled"));
});

const at = (box: Partial<Record<"top" | "bottom" | "height" | "left" | "right", number>>) =>
  box as Box;

// The header's first row at 1270 px: the brand ends at 229 and the navigation starts at 995. The
// filters' links span 857 to 1235 in a bar whose top is wherever it sticks or rests.
function mergeable(
  document: FakeElement,
  parts: Record<string, FakeElement>,
  nav = 995,
): Record<string, FakeElement> {
  const header = parts["header"] ?? assert.fail();
  const bar = parts["bar"] ?? assert.fail();
  const brand = new FakeElement();
  brand.box = at({ right: 229 });
  const navigation = new FakeElement();
  navigation.box = at({ left: nav });
  document.found.set(".brand", brand);
  document.found.set(".site-nav", navigation);
  bar.box = at({ top: 68, bottom: 120, height: 52, left: 0 });
  const list = Object.assign(new FakeElement(), { offsetLeft: 857, offsetTop: 8 });
  list.box = at({ left: 857, top: 76 });
  const first = new FakeElement();
  first.box = at({ left: 857, top: 76, bottom: 112 });
  const last = new FakeElement();
  last.box = at({ right: 1235, top: 76, bottom: 112 });
  Object.assign(list, { firstElementChild: first, lastElementChild: last });
  const animated = new FakeElement();
  animated.animations = () => [{ finished: new Promise((resolve) => setTimeout(resolve, 420)) }];
  bar.found.set(".filter", [animated]);
  bar.found.set("ul", list);
  header.box = at({ top: 0, bottom: 68, height: 68 });
  return { brand, navigation, list, last, animated };
}

test("mouse clicks do not toggle hover cards, while keyboard and touch still work", () => {
  const summary = new FakeElement();
  summary.closer.set("details.status-toggle > summary", summary);
  for (const [hover, detail, pointerType, expected] of [
    [true, 1, "mouse", true],
    [true, 0, "", false],
    [true, 1, "touch", false],
    [false, 1, "touch", false],
    [true, 1, "pen", false],
  ] as const) {
    const page = load({ href: `${ORIGIN}/news/s/submissions/`, hover });
    let prevented = false;
    page.dispatchDocument("click", {
      target: summary,
      detail,
      pointerType,
      preventDefault: () => {
        prevented = true;
      },
    });
    assert.equal(prevented, expected, `${hover}:${detail}:${pointerType}`);
  }
});

test("status cards choose the side with room and adapt when scrolling", () => {
  let status = new FakeElement();
  const card = new FakeElement();
  const summary = new FakeElement();
  card.box = at({ height: 250 });
  summary.box = at({ top: 740, bottom: 768, height: 28, left: 332, right: 420 });
  const page = load({
    href: `${ORIGIN}/news/s/submissions/`,
    setup: (document) => {
      status = new FakeElement();
      status.found.set(".status-card", card);
      status.found.set(".status-toggle > summary", summary);
      document.found.set(".status", [status]);
    },
  });
  assert.ok(status.classes.has("above"));
  assert.equal(card.styles.get("--status-max-height"), "722px");
  assert.equal(card.styles.get("--status-max-width"), "412px");
  summary.box = at({ top: 100, bottom: 128, height: 28, left: 332, right: 420 });
  page.dispatch("scroll");
  assert.ok(!status.classes.has("above"));
  assert.equal(card.styles.get("--status-max-height"), "654px");
});

test("a refreshed status is remeasured without reopening an Escape-dismissed card", () => {
  const status = new FakeElement();
  const summary = new FakeElement();
  const card = new FakeElement();
  status.closer.set(".status", status);
  status.found.set(".status-card", card);
  status.found.set(".status-toggle > summary", summary);
  status.classes.add("dismissed");
  summary.box = at({ top: 575, bottom: 603, height: 28, left: 332, right: 420 });
  card.box = at({ height: 402 });
  const page = load({ href: `${ORIGIN}/news/s/submissions/` });
  page.dispatchDocument("tracker:status-update", { type: "tracker:status-update", target: status });
  assert.ok(status.classes.has("above"));
  assert.ok(status.classes.has("dismissed"));
});

test("a hidden refreshed card is measured before hover applies", () => {
  const status = new FakeElement();
  const summary = new FakeElement();
  const card = new FakeElement();
  status.closer.set(".status", status);
  status.found.set(".status-card", card);
  status.found.set(".status-toggle > summary", summary);
  summary.box = at({ top: 575, bottom: 603, height: 28, left: 332, right: 420 });
  card.box = at({ height: 402 });
  card.display = "none";
  const page = load({ href: `${ORIGIN}/news/s/submissions/` });
  page.dispatchDocument("tracker:status-update", { type: "tracker:status-update", target: status });
  assert.ok(status.classes.has("above"));
  assert.ok(!status.classes.has("measuring"));
  status.classes.add("dismissed");
  card.styles.clear();
  page.dispatchDocument("tracker:status-update", { type: "tracker:status-update", target: status });
  assert.ok(status.classes.has("dismissed"));
  assert.equal(card.styles.size, 0);
});

test("a card preserves its scroll on internal pointer movement and hides when its trigger leaves the viewport", () => {
  let status = new FakeElement();
  const card = new FakeElement();
  const summary = new FakeElement();
  const child = new FakeElement();
  const prior = new FakeElement();
  card.box = at({ height: 240 });
  card.scrollHeight = 450;
  card.offsetHeight = 240;
  card.clientHeight = 238;
  card.scrollTop = 180;
  summary.box = at({ top: 740, bottom: 768, height: 28, left: 332, right: 420 });
  const page = load({
    href: `${ORIGIN}/news/s/submissions/`,
    width: 721,
    setup: (document) => {
      status = new FakeElement();
      status.found.set(".status-card", card);
      status.found.set(".status-toggle > summary", summary);
      status.contained.add(prior);
      child.closer.set(".status", status);
      document.found.set(".status", [status]);
    },
  });
  page.dispatchDocument("pointerover", {
    type: "pointerover",
    target: child,
    relatedTarget: prior,
  });
  assert.equal(card.scrollTop, 180);
  assert.equal(card.styles.get("--status-max-width"), "412px");
  summary.box = at({ top: -100, bottom: -72, height: 28, left: 332, right: 420 });
  page.dispatch("scroll");
  assert.ok(status.classes.has("offscreen"));
  summary.box = at({ top: 100, bottom: 128, height: 28, left: 332, right: 420 });
  page.dispatch("scroll");
  assert.ok(!status.classes.has("offscreen"));
});

test("Escape dismisses a hovered review card until the pointer leaves and re-enters", () => {
  const status = new FakeElement();
  const summary = new FakeElement();
  const disclosure = new FakeElement();
  const child = new FakeElement();
  const prior = new FakeElement();
  status.found.set(".status-toggle", disclosure);
  status.contained.add(prior);
  summary.closer.set(".status", status);
  child.closer.set(".status", status);
  disclosure.open = true;
  const page = load({ href: `${ORIGIN}/news/s/submissions/` });
  let prevented = false;
  page.dispatchDocument("keydown", {
    key: "Escape",
    target: summary,
    preventDefault: () => {
      prevented = true;
    },
  });
  assert.ok(prevented && status.classes.has("dismissed"));
  assert.equal(disclosure.open, false);
  page.dispatchDocument("pointerover", {
    type: "pointerover",
    target: child,
    relatedTarget: prior,
  });
  assert.ok(status.classes.has("dismissed"));
  page.dispatchDocument("pointerover", {
    type: "pointerover",
    target: summary,
    relatedTarget: null,
  });
  assert.ok(!status.classes.has("dismissed"));
});

test("Escape dismisses the hovered card before a different focused card", () => {
  const focused = new FakeElement();
  const hovered = new FakeElement();
  const summary = new FakeElement();
  summary.closer.set(".status", focused);
  const page = load({
    href: `${ORIGIN}/news/s/submissions/`,
    hover: true,
    setup: (document) => document.found.set(".status:hover", hovered),
  });
  let prevented = false;
  page.dispatchDocument("keydown", {
    key: "Escape",
    target: summary,
    preventDefault: () => {
      prevented = true;
    },
  });
  assert.ok(prevented && hovered.classes.has("dismissed"));
  assert.ok(!focused.classes.has("dismissed"));
});

test("stuck filters merge into the header's first row where it has room, and leave it a little past the edge", () => {
  let parts: Record<string, FakeElement> = {};
  const page = load({
    href: `${ORIGIN}/news/`,
    setup: (document) => {
      parts = timeline(document, () => `${ORIGIN}/news/`);
      mergeable(document, parts);
    },
  });
  const bar = parts["bar"] ?? assert.fail();
  const stream = parts["stream"] ?? assert.fail();
  assert.equal(bar.styles.get("--merge-x"), "-264px", "to end 24 px before the navigation");
  assert.equal(bar.styles.get("--merge-y"), "-60px", "to centre on the header's row");
  assert.ok(!bar.classes.has("merged"));
  assert.ok(!page.root.classes.has("chrome-ready"), "nothing animates before the page scrolls");
  const restAt = (rest: number) => {
    stream.box = { top: rest + 14, bottom: rest + 2414, height: 2400 };
    page.dispatch("scroll");
    return [bar.classes.has("stuck"), bar.classes.has("merged")];
  };
  assert.deepEqual(restAt(68), [false, false], "resting exactly under the header");
  assert.ok(page.root.classes.has("chrome-ready"));
  assert.deepEqual(restAt(67), [true, true]);
  assert.deepEqual(restAt(76), [false, true], "held while it is back by less than the margin");
  assert.deepEqual(restAt(79), [false, true]);
  assert.deepEqual(restAt(81), [false, false]);
  assert.deepEqual(restAt(72), [false, false], "and not merged again until it sticks");
});

test("moving filters cannot intercept clicks until the stagger finishes, including a reversal", async () => {
  let parts: Record<string, FakeElement> = {};
  const page = load({
    href: `${ORIGIN}/news/`,
    setup: (document) => {
      parts = timeline(document, () => `${ORIGIN}/news/`);
      mergeable(document, parts);
    },
  });
  const bar = parts["bar"] ?? assert.fail();
  const stream = parts["stream"] ?? assert.fail();
  page.dispatch("scroll");
  stream.box = { top: 80, bottom: 2480, height: 2400 };
  page.dispatch("scroll");
  assert.ok(bar.classes.has("merged"));
  assert.ok(bar.classes.has("moving"));
  await new Promise((resolve) => setTimeout(resolve, 100));
  stream.box = { top: 120, bottom: 2520, height: 2400 };
  page.dispatch("scroll");
  assert.ok(!bar.classes.has("merged"));
  assert.ok(bar.classes.has("moving"));
  await new Promise((resolve) => setTimeout(resolve, 450));
  assert.ok(!bar.classes.has("moving"));
});

test("the pointer guard follows animation completion rather than elapsed time", async () => {
  let parts: Record<string, FakeElement> = {};
  let animated: FakeElement | undefined;
  const done = Promise.withResolvers<void>();
  const page = load({
    href: `${ORIGIN}/news/`,
    setup: (document) => {
      parts = timeline(document, () => `${ORIGIN}/news/`);
      animated = mergeable(document, parts)["animated"];
    },
  });
  assert.ok(animated !== undefined);
  animated.animations = () => [{ finished: done.promise }];
  page.dispatch("scroll");
  const stream = parts["stream"] ?? assert.fail();
  const bar = parts["bar"] ?? assert.fail();
  stream.box = { top: 80, bottom: 2480, height: 2400 };
  page.dispatch("scroll");
  await new Promise((resolve) => setTimeout(resolve, 450));
  assert.ok(bar.classes.has("moving"));
  done.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.ok(!bar.classes.has("moving"));
});

test("reduced motion never blocks filter links", () => {
  let parts: Record<string, FakeElement> = {};
  const page = load({
    href: `${ORIGIN}/news/`,
    reduce: true,
    setup: (document) => {
      parts = timeline(document, () => `${ORIGIN}/news/`);
      mergeable(document, parts);
    },
  });
  page.dispatch("scroll");
  const stream = parts["stream"] ?? assert.fail();
  stream.box = { top: 80, bottom: 2480, height: 2400 };
  page.dispatch("scroll");
  assert.ok(!(parts["bar"] ?? assert.fail()).classes.has("moving"));
});

test("the filters are measured again whenever the filters, the brand or the navigation change size", () => {
  let parts: Record<string, FakeElement> = {};
  let watching: FakeElement[] = [];
  const resize: { watched: unknown[]; report?: () => void } = { watched: [] };
  load({
    href: `${ORIGIN}/news/`,
    resize,
    setup: (document) => {
      parts = timeline(document, () => `${ORIGIN}/news/`);
      const { brand, navigation, list } = mergeable(document, parts);
      watching = [list ?? assert.fail(), brand ?? assert.fail(), navigation ?? assert.fail()];
      document.found.set(".filters ul, .brand, .site-nav", watching);
    },
  });
  const bar = parts["bar"] ?? assert.fail();
  assert.deepEqual(resize.watched, watching);
  assert.equal(bar.styles.get("--merge-x"), "-264px");
  const navigation = watching[2] ?? assert.fail();
  navigation.box = at({ left: 990 });
  resize.report?.();
  assert.equal(bar.styles.get("--merge-x"), "-269px", "a font swapped in widened the navigation");
});

test("remeasuring a docked filter bar locks pointer hits until the move finishes", async () => {
  let parts: Record<string, FakeElement> = {};
  let navigation: FakeElement | undefined;
  const resize: { watched: unknown[]; report?: () => void } = { watched: [] };
  const page = load({
    href: `${ORIGIN}/news/`,
    resize,
    setup: (document) => {
      parts = timeline(document, () => `${ORIGIN}/news/`);
      navigation = mergeable(document, parts)["navigation"];
    },
  });
  page.dispatch("scroll");
  const stream = parts["stream"] ?? assert.fail();
  const bar = parts["bar"] ?? assert.fail();
  stream.box = { top: 80, bottom: 2480, height: 2400 };
  page.dispatch("scroll");
  await new Promise((resolve) => setTimeout(resolve, 450));
  assert.ok(!bar.classes.has("moving"));
  assert.ok(navigation !== undefined);
  navigation.box = at({ left: 990 });
  resize.report?.();
  assert.ok(bar.classes.has("moving"));
  await new Promise((resolve) => setTimeout(resolve, 450));
  assert.ok(!bar.classes.has("moving"));
});

test("filters that wrap onto a second line never merge into the header", () => {
  let parts: Record<string, FakeElement> = {};
  const page = load({
    href: `${ORIGIN}/news/`,
    setup: (document) => {
      parts = timeline(document, () => `${ORIGIN}/news/`);
      const { last } = mergeable(document, parts);
      if (last) last.box = at({ right: 900, top: 120, bottom: 156 });
    },
  });
  const bar = parts["bar"] ?? assert.fail();
  const stream = parts["stream"] ?? assert.fail();
  stream.box = { top: -18, bottom: 2382, height: 2400 };
  page.dispatch("scroll");
  assert.ok(bar.classes.has("stuck"));
  assert.ok(!bar.classes.has("merged"));
  assert.equal(bar.styles.get("--merge-x"), undefined);
});

test("filters without room in the header's first row stay stuck under it", () => {
  let parts: Record<string, FakeElement> = {};
  const page = load({
    href: `${ORIGIN}/news/`,
    setup: (document) => {
      parts = timeline(document, () => `${ORIGIN}/news/`);
      mergeable(document, parts, 600);
    },
  });
  const bar = parts["bar"] ?? assert.fail();
  const stream = parts["stream"] ?? assert.fail();
  stream.box = { top: -18, bottom: 2382, height: 2400 };
  page.dispatch("scroll");
  assert.ok(bar.classes.has("stuck"));
  assert.ok(!bar.classes.has("merged"));
  assert.equal(bar.styles.get("--merge-x"), undefined);
});

test("a filter chosen from the header's row lands the list right under the header and stays there", async () => {
  let parts: Record<string, FakeElement> = {};
  const page = load({
    href: `${ORIGIN}/news/`,
    answer: html(),
    parsed: nextPage(),
    reduce: true,
    setup: (document) => {
      parts = timeline(document, () => `${ORIGIN}/news/`);
      mergeable(document, parts);
    },
  });
  page.view.scrollY = 2000;
  const stream = parts["stream"] ?? assert.fail();
  stream.box = { top: -1400, bottom: 1000, height: 2400 };
  page.dispatch("scroll");
  assert.ok(parts["bar"]?.classes.has("merged"));
  page.dispatchDocument("click", click(parts["hn"] ?? assert.fail()));
  await settled();
  assert.deepEqual(page.view.scrolledTo, [2000 + (-1400 - 14) - (68 - 52)]);
  assert.ok(parts["bar"]?.classes.has("merged"));
});

// The page down the list with the filters merged, and a switch to a list `height` tall. The page
// is 3000 tall with a list of 2000 in an 800 window, so the filters stay put if the page can
// still scroll to 2000 + (-1400 - 14) - (68 - 52) = 570.
async function switchFromHeader(height: number) {
  let parts: Record<string, FakeElement> = {};
  const next = nextPage();
  const nextBody = next.querySelector(".stream-body") ?? assert.fail();
  nextBody.box = { top: 0, bottom: height, height };
  const page = load({
    href: `${ORIGIN}/news/`,
    answer: html(),
    parsed: next,
    transitions: "manual",
    setup: (document) => {
      parts = timeline(document, () => `${ORIGIN}/news/`);
      mergeable(document, parts);
    },
  });
  Object.assign(page.root, { scrollHeight: 3000, clientHeight: 800 });
  page.view.scrollY = 2000;
  const stream = parts["stream"] ?? assert.fail();
  const body = parts["body"] ?? assert.fail();
  stream.box = { top: -1400, bottom: 1000, height: 2400 };
  body.box = { top: -1350, bottom: 650, height: 2000 };
  page.dispatch("scroll");
  assert.ok(parts["bar"]?.classes.has("merged"));
  page.dispatchDocument("click", click(parts["hn"] ?? assert.fail()));
  await settled();
  return { page, body, nextBody };
}

test("a switch to a list too short to keep the filters in place moves the whole bar as one piece", async () => {
  const { page, body, nextBody } = await switchFromHeader(300);
  assert.ok(page.root.classes.has("vt-filter"));
  assert.ok(page.root.classes.has("vt-filter-move"), "the page can scroll only to 500");
  assert.deepEqual(body.measured, [{ visibility: "hidden", connected: true }]);
  assert.ok(!nextBody.connected, "the new list is measured hidden, then taken out again");
  const [switching] = page.pending;
  switching?.run();
  assert.equal(body.replacement, nextBody, "and that same list is swapped in");
  switching?.finish();
  await settled();
  assert.ok(!page.root.classes.has("vt-filter"));
  assert.ok(!page.root.classes.has("vt-filter-move"));
});

// At 340 the page stops at 540, short of 570, but the filters, 46 below the header's top
// edge, stay merged within its 12 px margin, so they do not move.
test("a switch that leaves the filters where they are slides the background alone, even when the page stops higher", async () => {
  for (const height of [340, 370, 2000]) {
    const { page } = await switchFromHeader(height);
    assert.ok(page.root.classes.has("vt-filter"));
    assert.ok(!page.root.classes.has("vt-filter-move"), String(height));
  }
});

test("a step back revealed while the page still loads places the filters before its first snapshot", () => {
  for (const passed of [true, false]) {
    let parts: Record<string, FakeElement> = {};
    const page = load({
      href: `${ORIGIN}/news/`,
      setup: (document) => {
        parts = timeline(document, () => `${ORIGIN}/news/`);
        mergeable(document, parts);
        Object.assign(document, { readyState: "loading" });
        const stream = parts["stream"] ?? assert.fail();
        stream.box = { top: -1400, bottom: 1000, height: 2400 };
        if (passed) Object.assign(parts["bar"] ?? {}, { nextElementSibling: parts["body"] });
      },
    });
    const bar = parts["bar"] ?? assert.fail();
    assert.ok(!bar.classes.has("merged"), "nothing is measured before the page is revealed");
    page.dispatch("pagereveal", transition());
    if (passed) {
      assert.ok(bar.classes.has("merged"), "the parser has passed the filters");
      assert.equal(bar.styles.get("--merge-x"), "-264px");
    } else {
      assert.ok(!bar.classes.has("merged"), "the filters may still be half parsed");
      assert.equal(bar.styles.get("--merge-x"), undefined);
    }
    assert.ok(!page.root.classes.has("chrome-ready"), "and nothing animates into place");
  }
});

function listing(document: FakeElement): FakeElement {
  const title = new FakeElement();
  title.box = { top: 300, bottom: 330, height: 30 };
  const row = new FakeElement();
  row.closer.set(".row-title", title);
  document.found.set(`a.row-link[href$="/e/${ID}"]`, row);
  return title;
}

function transition() {
  const { promise: finished, resolve: finish } = Promise.withResolvers<void>();
  return { viewTransition: { finished }, finish };
}

test("a title followed into its entry is named on the leaving page, until it is shown again", () => {
  let title = new FakeElement();
  const page = load({
    href: `${ORIGIN}/news/`,
    setup: (document) => {
      title = listing(document);
    },
  });
  page.dispatch("pageswap", {
    ...transition(),
    activation: { entry: { url: `${ORIGIN}/news/e/${ID}` } },
  });
  assert.ok(title.classes.has("vt-entry-title"));
  const note = JSON.parse(page.storage.get("tracker:vt-entry") ?? "null") as { id: string };
  assert.equal(note.id, ID);
  page.dispatch("pageshow", { persisted: true });
  assert.ok(!title.classes.has("vt-entry-title"));

  title.box = { top: 900, bottom: 930, height: 30 };
  page.storage.clear();
  page.dispatch("pageswap", {
    ...transition(),
    activation: { entry: { url: `${ORIGIN}/news/e/${ID}` } },
  });
  assert.ok(!title.classes.has("vt-entry-title"), "a title off screen does not fly");
  assert.equal(page.storage.size, 0);
});

test("the entry names its title from a fresh note, and only once", async () => {
  for (const [age, reduce, named] of [
    [100, false, true],
    [6000, false, false],
    [100, true, false],
  ] as const) {
    const heading = new FakeElement();
    heading.box = { top: 120, bottom: 180, height: 60 };
    const storage = new Map([
      ["tracker:vt-entry", JSON.stringify({ id: ID, at: Date.now() - age })],
    ]);
    const page = load({
      href: `${ORIGIN}/news/e/${ID}`,
      storage,
      reduce,
      setup: (document) => {
        document.found.set("h1.entry-title", heading);
      },
    });
    const reveal = transition();
    page.dispatch("pagereveal", reveal);
    assert.equal(heading.classes.has("vt-entry-title"), named, `age ${String(age)}`);
    assert.equal(storage.size, 0, "the note is read once");
    assert.ok(page.root.classes.has("revealed"));
    reveal.finish();
    await settled();
    assert.ok(!heading.classes.has("vt-entry-title"));
  }
});

test("the list names the title the reader came back from", () => {
  let title = new FakeElement();
  const storage = new Map([["tracker:vt-entry", JSON.stringify({ id: ID, at: Date.now() })]]);
  const page = load({
    href: `${ORIGIN}/news/`,
    storage,
    setup: (document) => {
      title = listing(document);
    },
  });
  page.dispatch("pagereveal", transition());
  assert.ok(title.classes.has("vt-entry-title"));
});

const ALL = `${ORIGIN}/news/`;
const HN = `${ORIGIN}/news/?source=hn`;

function racing(transitions: boolean | "manual" = false) {
  let parts: Record<string, FakeElement> = {};
  const answers = gate();
  const pages: Record<string, Parsed> = { [ALL]: nextPage("all"), [HN]: nextPage("hn") };
  const page = load({
    href: ALL,
    answer: answers.answer,
    parsed: (text) => pages[text],
    transitions,
    setup: (document) => {
      parts = timeline(document, () => ALL);
    },
  });
  const part = (name: string): FakeElement => parts[name] ?? assert.fail(name);
  return { page, answers, pages, part };
}

test("choosing the filter that still looks current during a step back loads it, and the late step is dropped", async () => {
  const { page, answers, pages, part } = racing();
  page.dispatchDocument("click", click(part("hn")));
  answers.open(HN);
  await settled();
  page.go(ALL);
  page.dispatch("popstate", { state: { trackerFilter: true } });
  assert.equal(part("hn").getAttribute("aria-current"), "page");
  page.dispatchDocument("click", click(part("hn")));
  answers.open(HN);
  await settled();
  answers.open(ALL);
  await settled();
  assert.deepEqual(
    page.fetched.map((one) => one.url),
    [HN, ALL, HN],
  );
  assert.deepEqual(page.pushed, [HN, HN]);
  assert.equal(part("body").replacement, pages[HN]?.querySelector(".stream-body"));
  assert.equal(part("hn").getAttribute("aria-current"), "page");
  assert.equal(part("all").getAttribute("aria-current"), null);
  assert.deepEqual(page.assigned, []);
});

test("choosing the shown filter again cancels a switch in flight, and its answer changes nothing", async () => {
  const { page, answers, part } = racing();
  page.dispatchDocument("click", click(part("hn")));
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.equal(part("body").getAttribute("aria-busy"), "true");
  page.dispatchDocument("click", click(part("all")));
  assert.equal(part("body").getAttribute("aria-busy"), null);
  answers.open(HN);
  await settled();
  assert.equal(part("body").replacement, null);
  assert.deepEqual(page.pushed, []);
  assert.equal(part("all").getAttribute("aria-current"), "page");
  assert.deepEqual(page.assigned, []);
});

test("a transition whose update runs after its switch was cancelled commits nothing", async () => {
  const { page, answers, part } = racing("manual");
  page.dispatchDocument("click", click(part("hn")));
  answers.open(HN);
  await settled();
  assert.equal(page.pending.length, 1);
  page.dispatchDocument("click", click(part("all")));
  page.pending[0]?.run();
  page.pending[0]?.finish();
  await settled();
  assert.equal(part("body").replacement, null);
  assert.deepEqual(page.pushed, []);
  assert.equal(part("hn").getAttribute("aria-current"), null);
  assert.ok(!page.root.classes.has("vt-filter"));
  assert.deepEqual(page.assigned, []);
});

test("an older transition ending leaves the newer one's marks in place", async () => {
  const { page, answers, part } = racing("manual");
  page.dispatchDocument("click", click(part("hn")));
  answers.open(HN);
  await settled();
  page.dispatchDocument("click", click(part("hn")));
  answers.open(HN);
  await settled();
  const [older, newer] = page.pending;
  assert.ok(older !== undefined && newer !== undefined);
  older.run();
  newer.run();
  assert.ok(page.root.styles.has("--vt-clip"));
  older.finish();
  await settled();
  assert.ok(page.root.classes.has("vt-filter"), "the newer switch is still marked");
  assert.ok(page.root.styles.has("--vt-clip"));
  newer.finish();
  await settled();
  assert.ok(!page.root.classes.has("vt-filter"));
  assert.ok(!page.root.styles.has("--vt-clip"));
  assert.deepEqual(page.pushed, [HN]);
});

test("a slow switch that ends in a normal load, or a page put in the back-forward cache, keeps no busy mark", async () => {
  {
    const { page, answers, part } = racing();
    page.dispatchDocument("click", click(part("hn")));
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.equal(part("body").getAttribute("aria-busy"), "true");
    answers.open(HN, { redirected: true });
    await settled();
    assert.deepEqual(page.assigned, [HN]);
    assert.equal(part("body").getAttribute("aria-busy"), null);
  }
  {
    const { page, answers, part } = racing("manual");
    page.dispatchDocument("click", click(part("hn")));
    answers.open(HN);
    await settled();
    page.pending[0]?.run();
    page.dispatchDocument("click", click(part("all")));
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.equal(part("body").getAttribute("aria-busy"), "true");
    page.dispatch("pagehide", { persisted: true });
    assert.equal(part("body").getAttribute("aria-busy"), null);
    assert.ok(!page.root.classes.has("vt-filter"));
    assert.ok(!page.root.styles.has("--vt-clip"));
    page.dispatch("pageshow", { persisted: true });
    answers.open(ALL);
    await settled();
    assert.equal(page.pending.length, 1, "the cancelled answer starts no transition");
    assert.deepEqual(page.assigned, []);
  }
});

test("a page restored from the cache after a step back was cut short shows the list for its address", async () => {
  const { page, answers, pages, part } = racing();
  page.dispatchDocument("click", click(part("hn")));
  answers.open(HN);
  await settled();
  assert.deepEqual(page.pushed, [HN]);
  page.go(ALL);
  page.dispatch("popstate", { state: { trackerFilter: true } });
  page.dispatch("pagehide", { persisted: true });
  page.dispatch("pageshow", { persisted: true });
  answers.open(ALL);
  await settled();
  assert.deepEqual(
    page.fetched.map((one) => one.url),
    [HN, ALL, ALL],
  );
  assert.equal(part("body").replacement, pages[ALL]?.querySelector(".stream-body"));
  assert.equal(part("all").getAttribute("aria-current"), "page");
  assert.equal(part("hn").getAttribute("aria-current"), null);
  assert.deepEqual(page.pushed, [HN], "the restore adds no history entry");
  assert.deepEqual(page.assigned, []);
});

test("a page restored from the cache after a switch was cut short keeps the list it shows", async () => {
  const { page, answers, part } = racing();
  page.dispatchDocument("click", click(part("hn")));
  page.dispatch("pagehide", { persisted: true });
  page.dispatch("pageshow", { persisted: true });
  answers.open(HN);
  await settled();
  assert.deepEqual(
    page.fetched.map((one) => one.url),
    [HN],
  );
  assert.equal(part("body").replacement, null);
  assert.equal(part("all").getAttribute("aria-current"), "page");
  assert.deepEqual(page.pushed, []);
  assert.deepEqual(page.assigned, []);
});

test("jumping back past a fragment to the first entry, whose state is empty, shows that entry's list", async () => {
  const { page, answers, pages, part } = racing();
  page.dispatchDocument("click", click(part("hn")));
  answers.open(HN);
  await settled();
  page.go(`${HN}#main`);
  page.dispatch("popstate", { state: null });
  page.go(HN);
  page.dispatch("popstate", { state: { trackerFilter: true } });
  page.go(`${HN}#main`);
  page.dispatch("popstate", { state: null });
  await settled();
  assert.deepEqual(
    page.fetched.map((one) => one.url),
    [HN],
    "a step that changes only the fragment fetches nothing",
  );
  page.go(ALL);
  page.dispatch("popstate", { state: null });
  answers.open(ALL);
  await settled();
  assert.deepEqual(
    page.fetched.map((one) => one.url),
    [HN, ALL],
  );
  assert.equal(part("body").replacement, pages[ALL]?.querySelector(".stream-body"));
  assert.equal(part("all").getAttribute("aria-current"), "page");
  assert.deepEqual(page.pushed, [HN]);
  assert.deepEqual(page.assigned, []);
});

test("stepping back to the shown address while another step loads cancels it", async () => {
  const { page, answers, part } = racing();
  page.go(HN);
  page.dispatch("popstate", { state: { trackerFilter: true } });
  page.go(ALL);
  page.dispatch("popstate", { state: null });
  answers.open(HN);
  await settled();
  assert.equal(part("body").replacement, null);
  assert.equal(part("all").getAttribute("aria-current"), "page");
  assert.deepEqual(page.assigned, []);
});

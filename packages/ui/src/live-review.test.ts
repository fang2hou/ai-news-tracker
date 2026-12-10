import assert from "node:assert/strict";
import { test } from "node:test";
import { Script, createContext } from "node:vm";

import { liveReviewScript } from "./live-review.ts";

type State = "queued" | "reading" | "published" | "declined";

function harness(initial: State = "queued", identity = false) {
  let next: State = initial;
  let response = { status: 200, type: "basic", redirected: false, ok: true };
  const calls: { url: string; options: Record<string, unknown> }[] = [];
  const timers = new Map<number, { run: () => void; delay: number }>();
  const listeners = new Map<string, (event?: { readonly persisted?: boolean }) => void>();
  let sequence = 0;
  let state: State = initial;
  let title = initial;
  let opened = true;
  let focused = false;
  let restoredFocus = false;
  let dismissed = false;
  let restoredDismissal = false;
  const emitted: string[] = [];
  let tracked = true;
  let removed = false;
  let missing = false;
  let signedIn = true;
  const expiryNotice = { hidden: true };
  const submitButton = { disabled: false };
  const formCard = {
    querySelector: (selector: string) =>
      selector === "[data-session-expired]" ? expiryNotice : submitButton,
  };
  let onFocusOut: ((event: { relatedTarget: unknown }) => void) | undefined;
  const inside = {};
  let visibility = "visible";
  const status = (kind: State, installed: boolean) => {
    const details = { open: installed && opened };
    const card = { style: { getPropertyValue: () => "", setProperty: () => {} } };
    return {
      kind,
      dispatchEvent: (event: Event) => {
        emitted.push(event.type);
        return true;
      },
      classList: {
        contains: (name: string) => installed && name === "dismissed" && dismissed,
        add: (name: string) => {
          if (name === "dismissed") restoredDismissal = true;
        },
      },
      querySelector: (selector: string) =>
        selector === "details"
          ? details
          : selector === ".status-card"
            ? card
            : {
                focus: () => {
                  restoredFocus = true;
                },
              },
      contains: () => installed && focused,
      matches: () => kind === "published" || kind === "declined",
      replaceWith: (replacement: { kind: State; querySelector(selector: string): unknown }) => {
        state = replacement.kind;
        opened = (replacement.querySelector("details") as { open: boolean }).open;
      },
    };
  };
  const row = {
    id: "s-0123456789abcdef",
    getAttribute: () => (state === "published" || state === "declined" ? null : state),
    removeAttribute: () => {
      tracked = false;
    },
    contains: (value: unknown) => focused && value === inside,
    remove: () => {
      removed = true;
    },
    addEventListener: (_name: string, run: (event: { relatedTarget: unknown }) => void) => {
      onFocusOut = run;
    },
    setAttribute: (_key: string, value: State) => {
      state = value;
    },
    querySelector: (selector: string) =>
      selector === ".status"
        ? status(state, true)
        : {
            replaceWith: (replacement: { text: State }) => {
              title = replacement.text;
            },
          },
  };
  const nextRow = () => ({
    classList: { contains: () => true },
    getAttribute: () => (next === "published" || next === "declined" ? null : next),
    querySelector: (selector: string) =>
      selector === ".status" ? status(next, false) : { text: next },
  });
  const doc = {
    readyState: "complete",
    get visibilityState() {
      return visibility;
    },
    querySelectorAll: () =>
      !tracked || removed || state === "published" || state === "declined" ? [] : [row],
    querySelector: (selector: string) =>
      selector === ".form-card[data-auth-required]" && identity ? formCard : null,
    getSelection: () => null,
    get activeElement() {
      return focused ? inside : null;
    },
    importNode: (node: unknown) => node,
    addEventListener: (name: string, run: (event?: { readonly persisted?: boolean }) => void) =>
      listeners.set(name, run),
  };
  const context = createContext({
    document: doc,
    location: {
      href: "https://example.com/app/s/submissions/?url=https%3A%2F%2Fexample.org%2F#s-0123456789abcdef",
    },
    URL,
    Event,
    AbortController,
    setTimeout: (run: () => void, delay: number) => {
      const id = ++sequence;
      timers.set(id, { run, delay });
      return id;
    },
    clearTimeout: (id: number) => timers.delete(id),
    fetch: async (url: string, options: Record<string, unknown>) => {
      calls.push({ url, options });
      return {
        ...response,
        headers: { get: () => "text/html; charset=utf-8" },
        text: async () => "page",
      };
    },
    DOMParser: class {
      parseFromString() {
        return {
          querySelector: (selector: string) =>
            selector === ".submit-page"
              ? {}
              : selector === ".form-card[data-auth-required] .post-form" && signedIn
                ? {}
                : null,
          getElementById: () => (missing ? null : nextRow()),
        };
      }
    },
    addEventListener: (name: string, run: (event?: { readonly persisted?: boolean }) => void) =>
      listeners.set(name, run),
  });
  new Script(liveReviewScript).runInContext(context);
  const fire = async (delay: number) => {
    const item = [...timers].find(([, timer]) => timer.delay === delay);
    assert.ok(item, `no timer for ${delay}ms`);
    timers.delete(item[0]);
    item[1].run();
    for (let i = 0; i < 8; i++) await new Promise((resolve) => setImmediate(resolve));
  };
  return {
    calls,
    timers,
    fire,
    state: () => state,
    form: () => ({ notice: expiryNotice, submit: submitButton }),
    title: () => title,
    opened: () => opened,
    restoredFocus: () => restoredFocus,
    restoredDismissal: () => restoredDismissal,
    emitted,
    dismiss: () => {
      dismissed = true;
    },
    removed: () => removed,
    missing: () => {
      missing = true;
    },
    signOut: () => {
      signedIn = false;
    },
    pageHide: () => listeners.get("pagehide")?.(),
    pageShow: () => listeners.get("pageshow")?.({ persisted: true }),
    focusOut: (within: boolean) => {
      onFocusOut?.({ relatedTarget: within ? inside : null });
    },
    next: (value: State) => {
      next = value;
    },
    response: (value: typeof response) => {
      response = value;
    },
    hide: (value: boolean) => {
      visibility = value ? "hidden" : "visible";
      listeners.get("visibilitychange")?.();
    },
    focus: () => {
      focused = true;
    },
  };
}

test("a visible pending row refreshes through reading to a final result without closing it", async () => {
  const h = harness();
  h.next("reading");
  h.focus();
  await h.fire(5000);
  assert.equal(h.state(), "reading");
  assert.equal(h.opened(), true);
  assert.equal(h.restoredFocus(), true);
  assert.equal(h.title(), "reading");
  assert.equal(h.calls[0]?.options["redirect"], "manual");
  assert.equal(h.calls[0]?.options["cache"], "no-store");
  assert.ok(!h.calls[0]?.url.includes("#"));
  h.next("declined");
  await h.fire(5000);
  assert.equal(h.state(), "declined");
  assert.equal(h.title(), "declined");
  assert.equal(h.timers.size, 0);
});

test("a refreshed focused card keeps its dismissal and asks for remeasurement", async () => {
  const h = harness();
  h.focus();
  h.dismiss();
  h.next("reading");
  await h.fire(5000);
  assert.equal(h.restoredFocus(), true);
  assert.equal(h.restoredDismissal(), true);
  assert.deepEqual(h.emitted, ["tracker:status-update"]);
});

test("a displaced pending row is retired rather than polled indefinitely", async () => {
  const h = harness();
  h.missing();
  await h.fire(5000);
  assert.equal(h.removed(), true);
  assert.equal(h.timers.size, 0);
});

test("a displaced focused row remains until focus leaves it", async () => {
  const h = harness();
  h.focus();
  h.missing();
  await h.fire(5000);
  assert.equal(h.removed(), false);
  assert.equal(h.timers.size, 0);
  h.focusOut(true);
  assert.equal(h.removed(), false);
  h.focusOut(false);
  assert.equal(h.removed(), true);
});

test("expired identity hides future polling and leaves the draft form in place", async () => {
  const h = harness("queued", true);
  h.signOut();
  await h.fire(5000);
  assert.equal(h.timers.size, 0);
  assert.equal(h.calls.length, 1);
  assert.equal(h.form().notice.hidden, false);
  assert.equal(h.form().submit.disabled, true);
  assert.equal(h.state(), "queued");
  h.pageShow();
  assert.equal(h.timers.size, 0);
});

test("authentication refusals show the warning and remain stopped after page restoration", async () => {
  for (const response of [
    { status: 401, type: "basic", redirected: false, ok: false },
    { status: 403, type: "basic", redirected: false, ok: false },
    { status: 0, type: "opaqueredirect", redirected: false, ok: false },
  ]) {
    const h = harness("queued", true);
    h.response(response);
    await h.fire(5000);
    assert.equal(h.form().notice.hidden, false);
    assert.equal(h.form().submit.disabled, true);
    h.pageHide();
    h.pageShow();
    assert.equal(h.timers.size, 0);
    assert.equal(h.calls.length, 1);
  }
});

test("a restored page resumes polling when the session has not expired", async () => {
  const h = harness("queued", true);
  h.pageHide();
  assert.equal(h.timers.size, 0);
  h.pageShow();
  await h.fire(0);
  assert.equal(h.calls.length, 1);
});

test("hidden tabs pause requests and resume when shown", async () => {
  const h = harness();
  h.hide(true);
  assert.equal(h.timers.size, 0);
  h.hide(false);
  await h.fire(0);
  assert.equal(h.calls.length, 1);
  assert.equal(h.state(), "queued");
});

test("an expired session stops polling, and transient failures back off", async () => {
  const h = harness();
  h.response({ status: 503, type: "basic", redirected: false, ok: false });
  await h.fire(5000);
  assert.ok([...h.timers.values()].some((timer) => timer.delay === 10000));
  h.response({ status: 0, type: "opaqueredirect", redirected: false, ok: false });
  await h.fire(10000);
  assert.equal(h.timers.size, 0);
  assert.equal(h.state(), "queued");
});

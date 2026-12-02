import type { GuardedFetch } from "@tracker/engine";
import { AppError } from "@tracker/kernel";

function url(input: string | URL | Request): string {
  if (typeof input === "string") return input;
  return input instanceof URL ? input.href : input.url;
}

/**
 * The fetch the provider SDK, or an injected provider, calls, on top of the platform's guarded
 * egress. The guarded fetch takes no signal, so the caller's abort is raced against it. A
 * `Request` input gives its method, headers, body and signal unless `init` names them, as fetch
 * does: request-signing code usually signs a `Request` and fetches it.
 */
export function sdkFetch(guarded: GuardedFetch, timeoutMs: number): typeof globalThis.fetch {
  return async (input, init) => {
    const request = input instanceof Request ? input : null;
    const body =
      init?.body !== undefined
        ? init.body
        : request === null || request.body === null
          ? undefined
          : await request.text();
    if (body !== undefined && body !== null && typeof body !== "string") {
      throw new AppError("internal", "The provider SDK sent a request body that is not text");
    }
    const signal = init?.signal ?? request?.signal ?? undefined;
    signal?.throwIfAborted();
    const response = guarded(url(input), {
      method: init?.method ?? request?.method ?? "GET",
      headers: Object.fromEntries(new Headers(init?.headers ?? request?.headers)),
      ...(typeof body === "string" ? { body } : {}),
      timeoutMs,
      // The request carries the provider key, so it must never follow a redirect elsewhere.
      redirect: "error",
    });
    if (signal === undefined) return response;
    return new Promise<Response>((resolve, reject) => {
      const onAbort = (): void => {
        reject(signal.reason);
        void response.then((late) => late.body?.cancel()).catch(() => undefined);
      };
      signal.addEventListener("abort", onAbort, { once: true });
      response.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
    });
  };
}

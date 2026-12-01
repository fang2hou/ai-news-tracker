import type { GuardedFetch } from "@tracker/engine";
import { AppError } from "@tracker/kernel";

function url(input: string | URL | Request): string {
  if (typeof input === "string") return input;
  return input instanceof URL ? input.href : input.url;
}

/**
 * The fetch the provider SDK calls, on top of the platform's guarded egress. The guarded fetch
 * takes no signal, so the SDK's abort is raced against it.
 */
export function sdkFetch(guarded: GuardedFetch, timeoutMs: number): typeof globalThis.fetch {
  return async (input, init) => {
    const body = init?.body;
    if (body !== undefined && body !== null && typeof body !== "string") {
      throw new AppError("internal", "The provider SDK sent a request body that is not text");
    }
    const signal = init?.signal ?? undefined;
    signal?.throwIfAborted();
    const response = guarded(url(input), {
      method: init?.method ?? "GET",
      headers: Object.fromEntries(new Headers(init?.headers)),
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

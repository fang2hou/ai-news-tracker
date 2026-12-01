import { AppError } from "@tracker/kernel";
import { z } from "zod";

/** Every address a hostname resolves to, A and AAAA together. */
export type Resolver = (hostname: string, signal: AbortSignal) => Promise<readonly string[]>;

export type Transport = typeof globalThis.fetch;

const DOH_ENDPOINT = "https://cloudflare-dns.com/dns-query";
const NOERROR = 0;
const NXDOMAIN = 3;
const RECORD_TYPES = { A: 1, AAAA: 28 } as const;

const answerSchema = z.object({
  Status: z.number(),
  Answer: z.array(z.object({ type: z.number(), data: z.string() })).optional(),
});

/**
 * A DNS-over-HTTPS resolver, the only resolver a Worker has, using Cloudflare's JSON API. The
 * request goes straight to the transport: its endpoint is fixed and public.
 */
export function dohResolver(transport: Transport, endpoint: string = DOH_ENDPOINT): Resolver {
  const lookup = async (
    hostname: string,
    type: keyof typeof RECORD_TYPES,
    signal: AbortSignal,
  ): Promise<readonly string[]> => {
    const url = new URL(endpoint);
    url.searchParams.set("name", hostname);
    url.searchParams.set("type", type);
    const response = await transport(url, {
      headers: { accept: "application/dns-json" },
      signal,
    });
    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      throw new AppError("upstream_unavailable", "DNS lookup failed", {
        details: { hostname, type, status: response.status },
      });
    }
    const parsed = answerSchema.safeParse(await response.json().catch(() => null));
    if (!parsed.success) {
      throw new AppError("upstream_unavailable", "DNS lookup returned an unreadable answer", {
        details: { hostname, type },
      });
    }
    // An answer section counts only under NOERROR. NXDOMAIN means no record of this family.
    if (parsed.data.Status === NXDOMAIN) return [];
    if (parsed.data.Status !== NOERROR) {
      throw new AppError("upstream_unavailable", "DNS lookup failed", {
        details: { hostname, type, dnsStatus: parsed.data.Status },
      });
    }
    return (parsed.data.Answer ?? [])
      .filter((answer) => answer.type === RECORD_TYPES[type])
      .map((answer) => answer.data);
  };

  return async (hostname, signal) => {
    const [v4, v6] = await Promise.all([
      lookup(hostname, "A", signal),
      lookup(hostname, "AAAA", signal),
    ]);
    return [...v4, ...v6];
  };
}

import assert from "node:assert/strict";
import { test } from "node:test";

import type { Transport } from "@tracker/engine/egress";

import { dohResolver } from "./dns.ts";

const dohAnswer =
  (a: unknown, aaaa: unknown, status = 200): Transport =>
  async (input) => {
    const type = new URL(new Request(input).url).searchParams.get("type");
    return Response.json(type === "A" ? a : aaaa, { status });
  };
test("dohResolver reads A and AAAA answers and ignores other record types", async () => {
  const answers: Record<string, unknown> = {
    A: {
      Status: 0,
      Answer: [
        { name: "www.example.com.", type: 5, data: "example.com." },
        { name: "example.com.", type: 1, data: "93.184.215.14" },
      ],
    },
    AAAA: { Status: 0, Answer: [{ name: "example.com.", type: 28, data: "2606:4700::1" }] },
  };
  const asked: string[] = [];
  const transport: Transport = async (input, init) => {
    const url = new URL(new Request(input).url);
    asked.push(
      `${url.origin}${url.pathname} ${url.searchParams.get("name")} ${url.searchParams.get("type")}`,
    );
    assert.equal(new Headers(init?.headers).get("accept"), "application/dns-json");
    return Response.json(answers[url.searchParams.get("type") ?? ""]);
  };
  const addresses = await dohResolver(transport)("www.example.com", AbortSignal.timeout(1000));
  assert.deepStrictEqual(addresses, ["93.184.215.14", "2606:4700::1"]);
  assert.deepStrictEqual(asked.toSorted(), [
    "https://cloudflare-dns.com/dns-query www.example.com A",
    "https://cloudflare-dns.com/dns-query www.example.com AAAA",
  ]);
});

test("dohResolver treats NXDOMAIN as no records and any other failure as unavailable", async () => {
  const signal = AbortSignal.timeout(1000);
  assert.deepStrictEqual(
    await dohResolver(dohAnswer({ Status: 3 }, { Status: 3 }))("x.test", signal),
    [],
  );
  assert.deepStrictEqual(
    await dohResolver(
      dohAnswer({ Status: 3 }, { Status: 0, Answer: [{ type: 28, data: "2606:4700::1" }] }),
    )("x.test", signal),
    ["2606:4700::1"],
  );
  for (const transport of [
    dohAnswer({ Status: 2 }, { Status: 0 }),
    dohAnswer({ nonsense: true }, { Status: 0 }),
    dohAnswer({ Status: 0 }, { Status: 0 }, 502),
  ]) {
    await assert.rejects(dohResolver(transport)("x.test", signal), {
      code: "upstream_unavailable",
    });
  }
});

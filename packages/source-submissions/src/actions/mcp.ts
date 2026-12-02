import { RUBRIC_DIMENSIONS } from "@tracker/editorial";
import { entryPath } from "@tracker/engine";
import type { ActionContext, Identity, SourceAction } from "@tracker/engine";
import type { Json } from "@tracker/kernel";
import { isAppError, sameSecret } from "@tracker/kernel";

import type { SubmissionsConfig } from "../config.ts";
import { MAX_NOTE_CHARS } from "../facts.ts";
import type { Facts } from "../facts.ts";
import { submittedLink } from "../link.ts";
import type { SubmittedLink } from "../link.ts";
import { recentSubmissions, remember } from "../recent.ts";
import { importanceOf, reasonOf, statusOf, submissionOf, titleOf } from "../view.ts";
import type { Submission } from "../view.ts";
import { PAGE_PATH } from "./form.ts";

// A stateless Model Context Protocol endpoint over HTTP: one JSON-RPC message per POST, answered
// with JSON. It serves the 2026-07-28 revision, where every request carries its version in
// `_meta` and its method in headers, and clients of 2025-11-25 and earlier, which open with
// `initialize`, on the same path (the specification's "dual-era" server). There are no sessions,
// no streams and no server requests: only the tools below.

export const MODERN_VERSIONS = ["2026-07-28"] as const;
export const LEGACY_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"] as const;
const SUPPORTED: readonly string[] = [...MODERN_VERSIONS, ...LEGACY_VERSIONS];
const SERVER = { name: "ai-news-tracker", version: "1.0.0" } as const;
// The tool list depends on who asks, so a client may keep it only for itself, and briefly.
const CACHE = { ttlMs: 5 * 60_000, cacheScope: "private" } as const;
const DEFAULT_LIST = 20;
const MAX_LIST = 50;
const META_VERSION = "io.modelcontextprotocol/protocolVersion";
const META_CAPABILITIES = "io.modelcontextprotocol/clientCapabilities";

const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;
const HEADER_MISMATCH = -32020;
const UNSUPPORTED_VERSION = -32022;

export const MCP_TOOLS = [
  "submit_item",
  "list_submissions",
  "get_submission",
  "force_publish",
] as const;
export type McpTool = (typeof MCP_TOOLS)[number];

/** The endpoint is there on an identity deployment, and with a bearer token on a passphrase one. */
export function mcpEnabled(config: SubmissionsConfig): boolean {
  return config.access === "identity" || config.access.mcpTokenSecret !== undefined;
}

/** What a caller can call: publishing anyway needs someone the platform identified. */
export function callableTools(identity: Identity | null): readonly McpTool[] {
  return identity === null ? MCP_TOOLS.filter((tool) => tool !== "force_publish") : MCP_TOOLS;
}

const linkSchema = (description: string) => ({
  type: "string",
  format: "uri",
  maxLength: 2048,
  description,
});

const TOOLS: Readonly<Record<McpTool, Json>> = {
  submit_item: {
    name: "submit_item",
    title: "Submit an article",
    description:
      "Submit a public page for review. The page is read and scored on the editorial rubric, and published and sent to chat channels if it clears the bar. A link already submitted returns the existing submission (created is false). The result names the page where its review appears.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["url"],
      properties: {
        url: linkSchema("The public http or https page to submit."),
        note: {
          type: "string",
          maxLength: MAX_NOTE_CHARS,
          description:
            "Optional: why it is worth reading, or an excerpt of it. When the page cannot be read, for example behind a sign-in, the note is the only evidence.",
        },
      },
    },
  },
  list_submissions: {
    name: "list_submissions",
    title: "Your submissions",
    description:
      "The newest submissions, newest first, each with its status (pending, published or declined), its title, and once judged its importance and the code of the reason it stands where it does. A caller the site identified sees only their own.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        limit: { type: "integer", minimum: 1, maximum: MAX_LIST, default: DEFAULT_LIST },
      },
    },
  },
  get_submission: {
    name: "get_submission",
    title: "How a submission was judged",
    description:
      "One submission by its link: its status, its title, and once judged the rubric (fit, impact, substance and evidence from 0 to 3, each with a reason), the importance derived from it, and the importance needed to publish.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["url"],
      properties: { url: linkSchema("The link that was submitted, in any spelling.") },
    },
  },
  force_publish: {
    name: "force_publish",
    title: "Publish anyway",
    description:
      "Publish and send a submission whatever its review said, recording who asked. It needs a submission that has been read and has a document to publish.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["url"],
      properties: { url: linkSchema("The link that was submitted, in any spelling.") },
    },
  },
};

function instructions(config: SubmissionsConfig, identity: Identity | null): string {
  return [
    "AI News Tracker publishes a judged feed of news for engineers who use AI in their daily development.",
    `Use submit_item to send a public link, with an optional note. Each link is read and scored on an editorial rubric (fit, impact, substance and evidence, 0 to 3 each, each with a reason). An importance of at least ${config.minImportance} out of 5 is published and sent to chat channels; anything else is declined.`,
    "Use get_submission to see how a link was judged, and list_submissions for the newest submissions.",
    ...(identity === null
      ? []
      : ["force_publish publishes a declined submission anyway, under your name."]),
  ].join(" ");
}

type Message = Readonly<Record<string, unknown>>;
type Id = string | number;

function isRecord(value: unknown): value is Message {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function rpcResult(id: Id, result: unknown): Response {
  return json({ jsonrpc: "2.0", id, result });
}

function rpcError(
  id: Id | null,
  code: number,
  message: string,
  status: number,
  data?: Json,
): Response {
  return json(
    { jsonrpc: "2.0", id, error: { code, message, ...(data === undefined ? {} : { data }) } },
    status,
  );
}

const accepted = (): Response => new Response(null, { status: 202 });

// A header value in the specification's Base64 sentinel form, decoded.
function headerValue(value: string | null): string | null {
  const encoded = value === null ? null : /^=\?base64\?([A-Za-z0-9+/=]*)\?=$/u.exec(value)?.[1];
  if (encoded === undefined || encoded === null) return value;
  try {
    return new TextDecoder().decode(Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0)));
  } catch {
    return null;
  }
}

/**
 * Who may call: on an identity deployment, an identified request; on a passphrase deployment, a
 * request carrying the bearer token. Null when it may, otherwise the 401 to answer.
 */
async function refused(
  ctx: ActionContext<Facts>,
  config: SubmissionsConfig,
  request: Request,
): Promise<Response | null> {
  const challenge = new Response(null, { status: 401, headers: { "www-authenticate": "Bearer" } });
  if (config.access === "identity") return ctx.identity === null ? challenge : null;
  const name = config.access.mcpTokenSecret;
  if (name === undefined) return challenge;
  const given = /^Bearer\s+(\S+)$/iu.exec(request.headers.get("authorization") ?? "")?.[1];
  let token: string;
  try {
    token = await ctx.secrets.get(name);
  } catch (error) {
    ctx.log.error("submissions.mcp_token_missing", {
      code: isAppError(error) ? error.code : "internal",
    });
    return challenge;
  }
  return given !== undefined && (await sameSecret(given, token)) ? null : challenge;
}

interface ToolOutcome {
  readonly structured: Json;
  readonly error?: string;
}

const failure = (text: string): ToolOutcome => ({ structured: null, error: text });

function pageUrl(ctx: ActionContext<Facts>, url: string): string {
  return `${ctx.siteOrigin}${ctx.sitePath(PAGE_PATH)}?${new URLSearchParams({ url }).toString()}`;
}

function summary(
  ctx: ActionContext<Facts>,
  config: SubmissionsConfig,
  submission: Submission,
): Record<string, Json> {
  const { entry, judgment } = submission;
  return {
    url: entry.url,
    title: titleOf(submission),
    status: statusOf(entry),
    submittedAt: new Date(entry.firstSeenAt).toISOString(),
    submitter: submission.facts?.submitter?.name ?? null,
    importance: judgment === null ? null : importanceOf(judgment),
    reason: reasonOf(config, submission),
    entryUrl:
      entry.listedAt === null ? null : `${ctx.siteOrigin}${ctx.sitePath(entryPath(entry.id))}`,
    page: pageUrl(ctx, entry.url),
  };
}

function urlArgument(args: Message): SubmittedLink | string {
  const given = args["url"];
  if (typeof given !== "string") return "url is required: the public http or https page.";
  return submittedLink(given) ?? "url must be a public http or https page on its default port.";
}

async function submitItem(
  ctx: ActionContext<Facts>,
  config: SubmissionsConfig,
  args: Message,
): Promise<ToolOutcome> {
  const link = urlArgument(args);
  if (typeof link === "string") return failure(link);
  const note = args["note"] === undefined || args["note"] === null ? "" : args["note"];
  if (typeof note !== "string" || note.trim().length > MAX_NOTE_CHARS) {
    return failure(`note must be text of at most ${MAX_NOTE_CHARS} characters.`);
  }
  const at = ctx.now();
  const { created, entry } = await ctx.entries.propose({
    key: link.url,
    url: link.url,
    title: link.url,
    publishedAt: null,
    tags: [],
    facts: { note: note.trim() === "" ? null : note.trim(), submitter: ctx.identity },
    origin: { name: link.host, icon: null },
    figure: null,
  });
  if (created)
    await remember(ctx.state, { key: link.url, at, entryId: entry.id }, config.recentLimit);
  ctx.log.info("submissions.submitted", { entry: entry.id, created, via: "mcp" });
  return {
    structured: { url: link.url, created, status: statusOf(entry), page: pageUrl(ctx, link.url) },
  };
}

async function listSubmissions(
  ctx: ActionContext<Facts>,
  config: SubmissionsConfig,
  args: Message,
): Promise<ToolOutcome> {
  const limit = args["limit"] ?? DEFAULT_LIST;
  if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > MAX_LIST) {
    return failure(`limit must be a whole number from 1 to ${MAX_LIST}.`);
  }
  const rows = await recentSubmissions(
    ctx.state,
    ctx.identity === null ? limit : config.recentLimit,
  );
  const found = await Promise.all(rows.map((row) => submissionOf(ctx.entries, row.key)));
  const own = found.filter(
    (one): one is Submission =>
      one !== null && (ctx.identity === null || one.facts?.submitter?.id === ctx.identity.id),
  );
  return {
    structured: { submissions: own.slice(0, limit).map((one) => summary(ctx, config, one)) },
  };
}

async function getSubmission(
  ctx: ActionContext<Facts>,
  config: SubmissionsConfig,
  args: Message,
): Promise<ToolOutcome> {
  const link = urlArgument(args);
  if (typeof link === "string") return failure(link);
  const submission = await submissionOf(ctx.entries, link.url);
  if (submission === null)
    return failure("No submission has this link. Submit it with submit_item.");
  const { judgment } = submission;
  return {
    structured: {
      ...summary(ctx, config, submission),
      rubric:
        judgment === null
          ? null
          : Object.fromEntries(
              RUBRIC_DIMENSIONS.map((dimension) => [dimension, judgment[dimension]]),
            ),
      minImportance: config.minImportance,
    },
  };
}

async function forcePublish(
  ctx: ActionContext<Facts>,
  config: SubmissionsConfig,
  args: Message,
): Promise<ToolOutcome> {
  const identity = ctx.identity;
  if (identity === null) return failure("Publishing anyway needs a caller the site identified.");
  const link = urlArgument(args);
  if (typeof link === "string") return failure(link);
  const published = await ctx.entries.promote(link.url, identity);
  const submission = await submissionOf(ctx.entries, link.url);
  ctx.log.info("submissions.forced", {
    entry: submission?.entry.id ?? null,
    promoted: published,
    via: "mcp",
  });
  if (!published || submission === null) {
    return failure(
      "It cannot be published now: the link is unknown, is being read, or has nothing to publish yet.",
    );
  }
  return { structured: summary(ctx, config, submission) };
}

const RUN: Readonly<
  Record<
    McpTool,
    (ctx: ActionContext<Facts>, config: SubmissionsConfig, args: Message) => Promise<ToolOutcome>
  >
> = {
  submit_item: submitItem,
  list_submissions: listSubmissions,
  get_submission: getSubmission,
  force_publish: forcePublish,
};

// A tool call: an unknown tool or malformed arguments are protocol errors; anything the tool can
// tell the model to correct is a result marked as an error.
async function callTool(
  ctx: ActionContext<Facts>,
  config: SubmissionsConfig,
  id: Id,
  params: Message,
  modern: boolean,
): Promise<Response> {
  const name = params["name"];
  const tool = callableTools(ctx.identity).find((one) => one === name);
  if (tool === undefined) return rpcError(id, INVALID_PARAMS, `Unknown tool: ${String(name)}`, 200);
  const args = params["arguments"] ?? {};
  if (!isRecord(args))
    return rpcError(id, INVALID_PARAMS, "arguments must be an object", modern ? 400 : 200);
  const outcome = await RUN[tool](ctx, config, args);
  const text = outcome.error ?? JSON.stringify(outcome.structured);
  return rpcResult(id, {
    ...(modern ? { resultType: "complete" } : {}),
    content: [{ type: "text", text }],
    ...(outcome.error === undefined
      ? { structuredContent: outcome.structured }
      : { isError: true }),
  });
}

function toolList(identity: Identity | null): Json[] {
  return callableTools(identity).map((tool) => TOOLS[tool]);
}

// 2026-07-28: the version and the method travel in the body and again in headers, which must agree.
async function modernRequest(
  ctx: ActionContext<Facts>,
  config: SubmissionsConfig,
  request: Request,
  id: Id,
  method: string,
  params: Message,
  meta: Message,
): Promise<Response> {
  const asked = meta[META_VERSION];
  if (request.headers.get("mcp-protocol-version") !== asked) {
    return rpcError(
      id,
      HEADER_MISMATCH,
      "Header mismatch: MCP-Protocol-Version does not match the request",
      400,
    );
  }
  if (typeof asked !== "string" || !MODERN_VERSIONS.some((version) => version === asked)) {
    return rpcError(id, UNSUPPORTED_VERSION, "Unsupported protocol version", 400, {
      supported: [...SUPPORTED],
      requested: String(asked),
    });
  }
  if (request.headers.get("mcp-method") !== method) {
    return rpcError(
      id,
      HEADER_MISMATCH,
      "Header mismatch: Mcp-Method does not match the request",
      400,
    );
  }
  if (!isRecord(meta[META_CAPABILITIES])) {
    return rpcError(id, INVALID_PARAMS, `Missing ${META_CAPABILITIES}`, 400);
  }
  const serverMeta = { _meta: { "io.modelcontextprotocol/serverInfo": SERVER } };
  switch (method) {
    case "server/discover":
      return rpcResult(id, {
        resultType: "complete",
        supportedVersions: [...SUPPORTED],
        capabilities: { tools: {} },
        instructions: instructions(config, ctx.identity),
        ...CACHE,
        ...serverMeta,
      });
    case "tools/list":
      return rpcResult(id, {
        resultType: "complete",
        tools: toolList(ctx.identity),
        ...CACHE,
        ...serverMeta,
      });
    case "tools/call":
      if (headerValue(request.headers.get("mcp-name")) !== params["name"]) {
        return rpcError(
          id,
          HEADER_MISMATCH,
          "Header mismatch: Mcp-Name does not match the tool",
          400,
        );
      }
      return callTool(ctx, config, id, params, true);
    default:
      return rpcError(id, METHOD_NOT_FOUND, "Method not found", 404);
  }
}

// 2025-11-25 and earlier: `initialize` negotiates a version once, and later requests may carry it
// in the `MCP-Protocol-Version` header.
async function legacyRequest(
  ctx: ActionContext<Facts>,
  config: SubmissionsConfig,
  request: Request,
  id: Id,
  method: string,
  params: Message,
): Promise<Response> {
  if (method === "initialize") {
    const asked = params["protocolVersion"];
    return rpcResult(id, {
      protocolVersion: LEGACY_VERSIONS.find((version) => version === asked) ?? LEGACY_VERSIONS[0],
      capabilities: { tools: {} },
      serverInfo: SERVER,
      instructions: instructions(config, ctx.identity),
    });
  }
  const header = request.headers.get("mcp-protocol-version");
  if (header !== null && MODERN_VERSIONS.some((version) => version === header)) {
    return rpcError(id, INVALID_PARAMS, `Missing ${META_VERSION} in params._meta`, 400);
  }
  if (header !== null && !LEGACY_VERSIONS.some((version) => version === header)) {
    return rpcError(id, UNSUPPORTED_VERSION, "Unsupported protocol version", 400, {
      supported: [...SUPPORTED],
      requested: header,
    });
  }
  switch (method) {
    case "ping":
      return rpcResult(id, {});
    case "tools/list":
      return rpcResult(id, { tools: toolList(ctx.identity) });
    case "tools/call":
      return callTool(ctx, config, id, params, false);
    default:
      return rpcError(id, METHOD_NOT_FOUND, "Method not found", 200);
  }
}

/**
 * The MCP endpoint at `/s/submissions/mcp`. The site's write boundary has already refused another
 * origin, a body over its cap and anything but JSON; this checks who may call before it reads the
 * message.
 */
export function mcpAction(config: SubmissionsConfig): SourceAction<Facts> {
  return {
    accepts: ["application/json"],
    async handle(ctx, request) {
      if (request.method !== "POST") {
        return new Response(null, { status: 405, headers: { allow: "POST" } });
      }
      const denied = await refused(ctx, config, request);
      if (denied !== null) return denied;
      let message: unknown;
      try {
        message = JSON.parse(await request.text());
      } catch {
        return rpcError(null, PARSE_ERROR, "Parse error", 400);
      }
      if (!isRecord(message) || message["jsonrpc"] !== "2.0") {
        return rpcError(null, INVALID_REQUEST, "Expected one JSON-RPC 2.0 message", 400);
      }
      const method = message["method"];
      if (typeof method !== "string") {
        // A client's answer to a server request: this endpoint never sends one.
        return "result" in message || "error" in message
          ? accepted()
          : rpcError(null, INVALID_REQUEST, "Missing method", 400);
      }
      if (!("id" in message)) return accepted();
      const id = message["id"];
      if (typeof id !== "string" && typeof id !== "number") {
        return rpcError(null, INVALID_REQUEST, "Invalid request id", 400);
      }
      const params = isRecord(message["params"]) ? message["params"] : {};
      const meta = isRecord(params["_meta"]) ? params["_meta"] : null;
      return meta !== null && META_VERSION in meta
        ? modernRequest(ctx, config, request, id, method, params, meta)
        : legacyRequest(ctx, config, request, id, method, params);
    },
  };
}

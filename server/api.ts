// The game server's HTTP API, as a plain Request → Response function. Vercel runs it from api/,
// and `npm run dev` / `vite preview` mount it through server/vite-plugin.ts.
//
//   GET  /api/health  → { ok, llm, llmLabel?, rooms }   rooms: "neon" | "poll" | null
//   POST /api/llm     { system, user, tier?, schema?, maxTokens? } → { text }
//                     system must be one of the game's skills (skills/*/SKILL.md)
//   POST /api/room    { op, room, … }
//     join                    → { peer, token, live: { url, query } | null, pollMs, heartbeatMs }
//     put   peer token presence → { ok }      saves this peer's presence (≤ 16 KB of JSON)
//     list  peer token etag?    → { etag, peers } or { etag, same: true }
//     seal  peer token          → { query }   a fresh Realtime capability for the room
//     leave peer token          → { ok }
import { GatewayError, visitorId, type Tier } from "./llm.js";
import {
  checkPeerToken,
  isPeerId,
  newPeerId,
  peerToken,
  roomKey,
  rowsTag,
  type RoomBackend,
} from "./rooms.js";

const MAX_BODY = 32 * 1024;
const MAX_PRESENCE = 16 * 1024;
/** A storyline prompt, plus the previous reply on a repair pass, fits well within this. */
const MAX_LLM_BODY = 128 * 1024;
/** How often browsers poll when Realtime isn't available. */
export const POLL_MS = 700;
/** How often a peer re-saves its presence so it isn't taken for gone. */
export const HEARTBEAT_MS = 20_000;

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
const fail = (status: number, error: string) => reply({ error }, status);

export async function handleApi(request: Request, backend: RoomBackend): Promise<Response> {
  const { pathname } = new URL(request.url);
  try {
    if (pathname === "/api/health") {
      if (request.method !== "GET" && request.method !== "HEAD")
        return fail(405, "method_not_allowed");
      const rooms = backend.store ? (backend.live ? "neon" : "poll") : null;
      const llm = backend.llm ? { llm: true, llmLabel: backend.llm.label } : { llm: false };
      return reply({ ok: true, ...llm, rooms });
    }
    if (pathname === "/api/room") {
      if (request.method !== "POST") return fail(405, "method_not_allowed");
      return await roomOp(request, backend);
    }
    if (pathname === "/api/llm") {
      if (request.method !== "POST") return fail(405, "method_not_allowed");
      return await llmOp(request, backend);
    }
    return fail(404, "not_found");
  } catch (e) {
    console.error(`[questloom] ${pathname}: ${e instanceof Error ? e.message : String(e)}`);
    return fail(500, "server_error");
  }
}

async function readBody(request: Request, limit = MAX_BODY): Promise<Record<string, any> | null> {
  if (Number(request.headers.get("content-length") ?? 0) > limit) return null;
  const text = await request.text();
  if (text.length > limit) return null;
  try {
    const value = JSON.parse(text);
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

async function roomOp(request: Request, backend: RoomBackend): Promise<Response> {
  const { store, live, secret } = backend;
  if (!store) return fail(503, "rooms_disabled");
  const body = await readBody(request);
  if (!body) return fail(400, "bad_request");
  const room = roomKey(body.room);
  if (!room) return fail(400, "bad_room");

  if (body.op === "join") {
    await store.prune(room);
    const peer = newPeerId();
    return reply({
      peer,
      token: peerToken(secret, room, peer),
      live: live ? { url: live.url, query: await live.seal(room) } : null,
      pollMs: POLL_MS,
      heartbeatMs: HEARTBEAT_MS,
    });
  }

  const peer = body.peer;
  if (!isPeerId(peer) || !checkPeerToken(secret, room, peer, body.token))
    return fail(401, "bad_token");
  switch (body.op) {
    case "put": {
      const presence = body.presence;
      if (!presence || typeof presence !== "object" || Array.isArray(presence))
        return fail(400, "bad_presence");
      const json = JSON.stringify(presence);
      if (Buffer.byteLength(json) > MAX_PRESENCE) return fail(413, "presence_too_large");
      await store.put(room, peer, json);
      return reply({ ok: true });
    }
    case "list": {
      const peers = await store.list(room);
      const etag = rowsTag(peers);
      return reply(body.etag === etag ? { etag, same: true } : { etag, peers });
    }
    case "seal":
      if (!live) return fail(409, "no_realtime");
      return reply({ query: await live.seal(room) });
    case "leave":
      await store.remove(room, peer);
      return reply({ ok: true });
    default:
      return fail(400, "bad_op");
  }
}

async function llmOp(request: Request, backend: RoomBackend): Promise<Response> {
  const { llm, prompts, limiter, secret } = backend;
  if (!llm || !prompts) return fail(503, "llm_disabled");
  const body = await readBody(request, MAX_LLM_BODY);
  if (!body) return fail(400, "bad_request");
  const { system, user, schema, maxTokens } = body;
  if (typeof system !== "string" || typeof user !== "string" || !user.trim())
    return fail(400, "bad_prompt");
  // Only the game's own prompts: this endpoint isn't a general-purpose LLM for the internet.
  if (!prompts.has(system.trim())) return fail(403, "unknown_prompt");
  if (body.tier !== undefined && body.tier !== "default" && body.tier !== "quick")
    return fail(400, "bad_tier");
  if (schema !== undefined && (!schema || typeof schema !== "object" || Array.isArray(schema)))
    return fail(400, "bad_schema");
  const tier: Tier = body.tier ?? "default";
  if (limiter && !(await limiter.allow(visitorId(request, secret), tier)))
    return fail(429, "llm_rate_limited");
  try {
    const text = await llm.complete({
      system,
      user,
      tier,
      schema,
      maxTokens:
        typeof maxTokens === "number" && Number.isFinite(maxTokens) ? maxTokens : undefined,
    });
    return reply({ text });
  } catch (e) {
    // Everything here is the gateway's side: an error answer, an unreachable host, a timeout.
    console.error(`[questloom] /api/llm: ${e instanceof Error ? e.message : String(e)}`);
    if (e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError"))
      return fail(504, "llm_timeout");
    // 429: the gateway's per-minute token limit, or the account's daily spend cap.
    if (e instanceof GatewayError && e.status === 429) return fail(429, "llm_quota");
    return fail(502, "llm_upstream");
  }
}

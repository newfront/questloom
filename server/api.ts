// The game server's HTTP API, as a plain Request → Response function. Vercel runs it from api/,
// and `npm run dev` / `vite preview` mount it through server/vite-plugin.ts.
//
//   GET  /api/health  → { ok, llm, rooms }   rooms: "neon" | "poll" | null
//   POST /api/room    { op, room, … }
//     join                    → { peer, token, live: { url, query } | null, pollMs, heartbeatMs }
//     put   peer token presence → { ok }      saves this peer's presence (≤ 16 KB of JSON)
//     list  peer token etag?    → { etag, peers } or { etag, same: true }
//     seal  peer token          → { query }   a fresh Realtime capability for the room
//     leave peer token          → { ok }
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
      return reply({ ok: true, llm: false, rooms });
    }
    if (pathname === "/api/room") {
      if (request.method !== "POST") return fail(405, "method_not_allowed");
      return await roomOp(request, backend);
    }
    return fail(404, "not_found");
  } catch (e) {
    console.error(`[questloom] ${pathname}: ${e instanceof Error ? e.message : String(e)}`);
    return fail(500, "server_error");
  }
}

async function readBody(request: Request): Promise<Record<string, any> | null> {
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY) return null;
  const text = await request.text();
  if (text.length > MAX_BODY) return null;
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

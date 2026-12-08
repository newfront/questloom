import { randomBytes } from "node:crypto";
import { afterAll, describe, expect, inject, it } from "vitest";
import { handleApi } from "../server/api";
import { neonLive, PEERS_TABLE, roomBackend, type LiveRooms } from "../server/rooms";
import { freshCode, roomOp, testBackend } from "./helpers/game-server";

const url = inject("databaseUrl");
const health = async (backend: Parameters<typeof handleApi>[1]) =>
  (await handleApi(new Request("http://questloom.test/api/health"), backend)).json();
/** The secret format Neon Realtime issues (`nrt_live_1` + 32 random bytes). */
const realtimeSecret = () => `nrt_live_1${randomBytes(32).toString("base64url")}`;

describe("game server configuration", () => {
  it("turns rooms on with DATABASE_URL and push updates on with the Realtime variables", async () => {
    expect(roomBackend({})).toMatchObject({ store: null, live: null });
    // Never connected (pools are lazy), so it needs no credentials.
    const db = "postgres://localhost:54318/questloom";
    const polled = roomBackend({ DATABASE_URL: db });
    const live = roomBackend({
      DATABASE_URL: db,
      NEON_REALTIME_URL: "wss://realtime.test",
      NEON_REALTIME_SECRET: realtimeSecret(),
    });
    expect(polled.store).not.toBeNull();
    expect(polled.live).toBeNull();
    expect(live.live?.url).toBe("wss://realtime.test");
    expect(await health(polled)).toEqual({ ok: true, llm: false, rooms: "poll" });
    expect(await health(live)).toEqual({ ok: true, llm: false, rooms: "neon" });
    expect(await health(roomBackend({}))).toEqual({ ok: true, llm: false, rooms: null });
    // Every instance of a deployment derives the same token key, without a separate secret.
    expect(roomBackend({ DATABASE_URL: db }).secret).toBe(polled.secret);
    expect(roomBackend({ DATABASE_URL: db, QUESTLOOM_ROOM_SECRET: "x" }).secret).not.toBe(
      polled.secret,
    );
    await Promise.all([polled.pool?.end(), live.pool?.end()]);
  });

  it("keeps polling rooms when the Realtime secret is malformed", async () => {
    const b = roomBackend({
      DATABASE_URL: "postgres://localhost/x",
      NEON_REALTIME_URL: "wss://realtime.test",
      NEON_REALTIME_SECRET: "not-a-secret",
    });
    expect(b.store).not.toBeNull();
    expect(b.live).toBeNull();
    await b.pool?.end();
  });

  it("seals one stable query per room with the Neon Realtime SDK", async () => {
    const live = neonLive({ url: "wss://realtime.test", secret: realtimeSecret(), db: "neondb" });
    const [a, again, other] = await Promise.all([
      live.seal("ql-abcd"),
      live.seal("ql-abcd"),
      live.seal("ql-wxyz"),
    ]);
    expect(a.capability).toEqual(expect.any(String));
    expect(a.capability).not.toContain("questloom_room_peers"); // the SQL is encrypted
    expect(a.expiresAt).toBeGreaterThan(Date.now() + 30_000);
    expect(again.queryFingerprint).toBe(a.queryFingerprint); // so renewals are accepted
    expect(other.queryFingerprint).not.toBe(a.queryFingerprint);
  });
});

describe.skipIf(!url)("game server API on Postgres 18", () => {
  const backend = url ? testBackend(url) : null;
  afterAll(() => backend?.pool.end());
  const post = (body: unknown) => roomOp(backend, body);
  const join = async (room: string) => (await post({ op: "join", room })).body;
  const key = (room: string) => `ql-${room.toLowerCase()}`;

  it("joins, saves presence and lists the room", async () => {
    const room = freshCode();
    const host = await join(room);
    const phone = await join(room);
    expect(host).toMatchObject({ peer: expect.stringMatching(/^p-/), live: null, pollMs: 700 });
    expect(phone.peer).not.toBe(host.peer);
    const hostView = { h: { code: room, heroes: [["fighter", "Bryn"]] } };
    const playerState = { p: { table: room, name: "Ada", ready: 1 } };
    expect((await post({ op: "put", room, ...host, presence: hostView })).status).toBe(200);
    expect((await post({ op: "put", room, ...phone, presence: playerState })).status).toBe(200);
    const listed = await post({ op: "list", room, ...phone });
    expect(listed.body.peers).toHaveLength(2);
    expect(listed.body.peers.map((p) => p.presence)).toEqual(
      expect.arrayContaining([hostView, playerState]),
    );
    // Codes ignore case and punctuation, like the other room transports.
    const same = await post({ op: "list", room: ` ${room.toLowerCase()}!`, ...phone });
    expect(same.body.etag).toBe(listed.body.etag);
    // A poll that has nothing new gets a short answer.
    const unchanged = await post({ op: "list", room, ...phone, etag: listed.body.etag });
    expect(unchanged.body).toEqual({ etag: listed.body.etag, same: true });
  });

  it("only lets a peer write as itself, in its own room", async () => {
    const room = freshCode();
    const a = await join(room);
    const b = await join(room);
    const presence = { p: { name: "Mallory" } };
    expect((await post({ op: "put", room, peer: a.peer, token: b.token, presence })).status).toBe(
      401,
    );
    expect((await post({ op: "put", room, peer: a.peer, presence })).status).toBe(401);
    expect((await post({ op: "put", room: freshCode(), ...a, presence })).status).toBe(401);
    expect((await post({ op: "leave", room, peer: a.peer, token: b.token })).status).toBe(401);
    expect((await post({ op: "list", room, peer: "p-0123456789abcdef", token: "x" })).status).toBe(
      401,
    );
  });

  it("rejects malformed requests", async () => {
    const room = freshCode();
    const a = await join(room);
    const auth = { room, peer: a.peer, token: a.token };
    expect((await post({ op: "join", room: "!!" })).status).toBe(400);
    expect((await post({ op: "join" })).status).toBe(400);
    expect((await post({ op: "join", room: "x".repeat(17) })).status).toBe(400);
    expect((await post("{not json")).status).toBe(400);
    expect((await post({ ...auth, op: "put", presence: [1, 2] })).status).toBe(400);
    expect((await post({ ...auth, op: "put", presence: "hi" })).status).toBe(400);
    expect((await post({ ...auth, op: "put", presence: { v: "x".repeat(17_000) } })).status).toBe(
      413,
    );
    expect((await post({ ...auth, op: "dance" })).status).toBe(400);
    expect((await post({ ...auth, op: "seal" })).status).toBe(409); // no Realtime here
    const get = await handleApi(new Request("http://questloom.test/api/room"), backend);
    expect(get.status).toBe(405);
    const off = await roomOp({ store: null, live: null, secret: "x" }, { op: "join", room });
    expect(off.status).toBe(503);
  });

  it("drops peers that go quiet, and peers that leave", async () => {
    const room = freshCode();
    const host = await join(room);
    const phone = await join(room);
    await post({ op: "put", room, ...host, presence: { h: 1 } });
    await post({ op: "put", room, ...phone, presence: { p: 1 } });
    // The phone locked two minutes ago and stopped sending heartbeats.
    await backend.pool.query(
      `update ${PEERS_TABLE} set updated_at = now() - interval '2 minutes' where peer = $1`,
      [phone.peer],
    );
    const listed = await post({ op: "list", room, ...host });
    expect(listed.body.peers.map((p) => p.peer)).toEqual([host.peer]);
    // Any write in the room deletes the quiet rows, so Realtime subscribers see them go too.
    await post({ op: "put", room, ...host, presence: { h: 2 } });
    const { rows } = await backend.pool.query(`select peer from ${PEERS_TABLE} where room = $1`, [
      key(room),
    ]);
    expect(rows.map((r) => r.peer)).toEqual([host.peer]);
    expect((await post({ op: "leave", room, ...host })).status).toBe(200);
    expect((await post({ op: "list", room, ...host })).body.peers).toEqual([]);
  });

  it("hands out sealed Realtime queries when Realtime is configured", async () => {
    const sealed: string[] = [];
    const live: LiveRooms = {
      url: "wss://realtime.test",
      async seal(room) {
        sealed.push(room);
        return {
          capability: `cap:${room}`,
          queryFingerprint: room,
          expiresAt: Date.now() + 60_000,
        };
      },
    };
    const withLive = { ...backend, live };
    const room = freshCode();
    const peer = (await roomOp(withLive, { op: "join", room })).body;
    expect(peer.live).toEqual({
      url: "wss://realtime.test",
      query: expect.objectContaining({ capability: `cap:${key(room)}` }),
    });
    const renewed = await roomOp(withLive, { op: "seal", room, ...peer });
    expect(renewed.body.query.queryFingerprint).toBe(key(room));
    expect(sealed).toEqual([key(room), key(room)]);
  });
});

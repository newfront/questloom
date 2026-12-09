import { afterAll, describe, expect, inject, it } from "vitest";
import type { LiveRooms, RoomStore } from "../server/rooms";
import { createSeed } from "../src/core/campaign/seed";
import {
  apiRoom,
  type ApiRoomOptions,
  type LiveClient,
  type LiveSnapshot,
  type LiveSubscription,
  type SealedQuery,
} from "../src/net/api-room";
import type { Room } from "../src/net/room";
import { HostSession } from "../src/session/host-session";
import { TableHost } from "../src/session/table";
import { fetchFrom, freshCode, testBackend, until } from "./helpers/game-server";

const url = inject("databaseUrl");
const me = (room: Room) => room.peers().find((p) => p.isMe)?.peer;
const presenceOf = (room: Room, peer: string) =>
  room.peers().find((p) => p.peer === peer && !p.isMe)?.presence;

/** Stands in for Neon Realtime: pushes the room's rows every 15 ms, "stale" once expired. */
class FakeSubscription implements LiveSubscription {
  listeners = new Set<(s: LiveSnapshot) => void>();
  renewals = 0;
  status = "connecting";
  expiresAt: number;
  stopped = false;
  timer: ReturnType<typeof setInterval>;
  constructor(store: RoomStore, query: SealedQuery) {
    this.expiresAt = query.expiresAt;
    this.timer = setInterval(async () => {
      const rows = await store.list(query.capability);
      if (this.stopped) return;
      this.status = Date.now() < this.expiresAt ? "live" : "stale";
      this.emit({
        status: this.status,
        data: rows.map(({ peer, presence }) => ({ peer, presence })),
      });
    }, 15);
  }
  emit(s: LiveSnapshot) {
    for (const fn of this.listeners) fn(s);
  }
  onChange(fn: (s: LiveSnapshot) => void) {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }
  async renew(query: SealedQuery) {
    this.renewals++;
    this.expiresAt = query.expiresAt;
  }
  unsubscribe() {
    this.stopped = true;
    clearInterval(this.timer);
    this.status = "closed";
  }
  fail(code: string) {
    this.stopped = true;
    clearInterval(this.timer);
    this.emit({ status: "error", error: { code, message: code } });
  }
}
function fakeRealtime(store: RoomStore) {
  const subs: FakeSubscription[] = [];
  const connect = async (): Promise<LiveClient> => ({
    subscribe(query) {
      const sub = new FakeSubscription(store, query);
      subs.push(sub);
      return sub;
    },
    close() {},
  });
  // Capabilities that expire 10.3 s out, so the room renews them ~300 ms after subscribing.
  const live: LiveRooms = {
    url: "wss://realtime.test",
    seal: async (room) => ({
      capability: room,
      queryFingerprint: room,
      expiresAt: Date.now() + 10_300,
    }),
  };
  return { connect, subs, live };
}

describe.skipIf(!url)("rooms over the game server", () => {
  const backend = url ? testBackend(url) : null;
  afterAll(() => backend?.pool.end());
  const polled: ApiRoomOptions = { fetch: backend && fetchFrom(backend), pollMs: 15 };

  it("shares presence between peers, merges patches and drops a peer that leaves", async () => {
    const code = freshCode();
    const a = await apiRoom(code, polled);
    const b = await apiRoom(code, polled);
    const [idA, idB] = [me(a), me(b)];
    expect(a.kind).toBe("game server");
    a.setPresence({ h: { code } });
    b.setPresence({ p: { name: "Ada" } });
    await until(() => presenceOf(a, idB), "a to see b");
    await until(() => presenceOf(b, idA), "b to see a");
    expect(presenceOf(b, idA)).toEqual({ h: { code } });
    b.setPresence({ p: null, q: 1 }); // like the other transports: null deletes a key
    await until(() => presenceOf(a, idB)?.q === 1, "b's patch to arrive");
    expect(presenceOf(a, idB)).toEqual({ q: 1 });
    b.leave();
    await until(() => !presenceOf(a, idB), "b to be gone");
    a.leave();
  });

  it("carries the host ⇄ phone protocol: a claim, and the host's view on the phone", async () => {
    const code = freshCode();
    const session = new HostSession({
      seed: createSeed("API-ROOM-1"),
      tableCode: code,
      rngSeed: "a",
    });
    const hostRoom = await apiRoom(code, polled);
    const table = new TableHost(session, hostRoom);
    const phone = await apiRoom(code, polled);
    const phoneId = me(phone);
    const hero = session.seed.heroIds[0];
    phone.setPresence({ p: { table: code, name: "Ada", hero, ready: 1 } });
    await until(() => table.claims[hero] === phoneId, "the host to see the phone's claim");
    const view = () => phone.peers().find((p) => !p.isMe && p.presence.h)?.presence.h;
    await until(
      () => view()?.heroes.find((row) => row[0] === hero)?.[4] === phoneId,
      "the phone to see its claim in the host's view",
    );
    expect(view()).toMatchObject({ code, ph: "lobby" });
    expect(table.players.get(phoneId)).toMatchObject({ name: "Ada", hero, ready: true });
    phone.leave();
    await until(() => table.claims[hero] === undefined, "the claim to be released");
    table.dispose();
    hostRoom.leave();
  });

  it("uses Neon Realtime when offered, renews before expiry, and polls if Realtime fails", async () => {
    const rt = fakeRealtime(backend.store);
    const opts: ApiRoomOptions = {
      fetch: fetchFrom({ ...backend, live: rt.live }),
      connect: rt.connect,
      pollMs: 15,
      liveRetryMs: 60_000,
    };
    const code = freshCode();
    const a = await apiRoom(code, opts);
    const b = await apiRoom(code, opts);
    expect(a.kind).toBe("Neon realtime");
    b.setPresence({ p: { name: "Ada" } });
    await until(() => presenceOf(a, me(b)), "a to see b through Realtime");
    await until(() => rt.subs.every((s) => s.renewals > 0), "both to renew their capability");
    expect(rt.subs.every((s) => s.status === "live")).toBe(true);

    const [subA] = rt.subs;
    subA.fail("upstream_rejected");
    expect(a.kind).toBe("game server (polling)");
    b.setPresence({ p: { name: "Ada", ready: 1 } });
    await until(() => presenceOf(a, me(b))?.p?.ready === 1, "a to keep up by polling");
    a.leave();
    b.leave();
    expect(rt.subs.map((s) => s.status)).toEqual(["closed", "closed"]);
  });

  it("joins again as a new peer if the server stops accepting its token", async () => {
    const server = { ...backend };
    const opts: ApiRoomOptions = { fetch: fetchFrom(server), pollMs: 15 };
    const code = freshCode();
    const a = await apiRoom(code, opts);
    const b = await apiRoom(code, opts);
    a.setPresence({ h: 1 });
    b.setPresence({ p: 1 });
    await until(() => presenceOf(b, me(a)), "b to see a");
    const before = me(a);
    server.secret = "rotated"; // as if QUESTLOOM_ROOM_SECRET changed mid-game
    a.setPresence({ h: 2 });
    await until(() => me(a) !== before, "a to join again");
    await until(() => presenceOf(b, me(a))?.h === 2, "b to see a's new peer");
    // a's old row can't be deleted with a token the server no longer accepts: it lingers (stale)
    // until the server drops quiet peers, so a never sees its old self.
    expect(presenceOf(a, before)).toBeUndefined();
    a.leave();
    b.leave();
  });
});

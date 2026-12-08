// A Room over the Questloom game server (server/api.ts, deployed as Vercel functions).
//
// Each peer saves its presence with POST /api/room (one request in flight; newer changes go out
// when it returns). Everyone else's presence arrives through Neon Realtime when the server offers
// it: a live query on the room's rows that the server seals and this client renews before the
// 60-second capability expires. Without Realtime, or while it is down, the room polls instead.
import type { Peer, Presence, Room } from "./room";

/** A Neon Realtime capability for the room's live query. Opaque here: the server seals it. */
export interface SealedQuery {
  capability: string;
  queryFingerprint: string;
  expiresAt: number;
}
/** A row of the room, from the live query or a poll. */
export interface RoomRow {
  peer: string;
  presence: unknown;
}
export interface LiveSnapshot {
  status: string;
  data?: readonly RoomRow[];
  error?: { code?: string; message?: string };
}
/** The part of a @neon/realtime subscription that the room uses. */
export interface LiveSubscription {
  onChange(listener: (snapshot: LiveSnapshot) => void): () => void;
  renew(query: SealedQuery): Promise<void>;
  unsubscribe(): void;
}
export interface LiveClient {
  subscribe(query: SealedQuery): LiveSubscription;
  close(): void;
}

export interface ApiRoomOptions {
  /** Where the Questloom API lives; default: this page's origin. */
  base?: string;
  fetch?: typeof fetch;
  /** Opens a Realtime client; default: @neon/realtime/client, loaded on first use. */
  connect?: (url: string) => Promise<LiveClient>;
  /** Test overrides for the server's suggested intervals, and the first Realtime retry. */
  pollMs?: number;
  heartbeatMs?: number;
  liveRetryMs?: number;
}

interface Joined {
  peer: string;
  token: string;
  live: { url: string; query: SealedQuery } | null;
  pollMs?: number;
  heartbeatMs?: number;
}

/** Renew a sealed query this long before it expires (the SDK's own bindings use 10 s). */
const RENEW_EARLY_MS = 10_000;
const RETRY_MS = 1_000;
/** Poll while a Realtime subscription has been anything but live for this long. */
const LIVE_WATCHDOG_MS = 8_000;
const MAX_BACKOFF_MS = 8_000;
const MAX_LIVE_RETRY_MS = 5 * 60_000;

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
const isAuthError = (e: unknown) => e instanceof HttpError && e.status === 401;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Joins a table's room on the game server (retrying briefly); rejects if it can't. */
export async function apiRoom(code: string, opts: ApiRoomOptions = {}): Promise<Room> {
  const room = new ApiRoom(code, opts);
  await room.start();
  return room;
}

async function connectRealtime(url: string): Promise<LiveClient> {
  const { createRealtimeClient } = await import("@neon/realtime/client");
  const client = createRealtimeClient({ url: url.replace(/^http/, "ws") });
  return { subscribe: (query) => client.subscribe<RoomRow>(query), close: () => client.close() };
}

function asPresence(v: unknown): Presence | null {
  if (typeof v === "string")
    try {
      v = JSON.parse(v);
    } catch {
      return null;
    }
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Presence) : null;
}

class ApiRoom implements Room {
  code: string;
  opts: ApiRoomOptions;
  joined: Joined;
  /** Ids this room had before a re-join; their rows linger until the server drops them. */
  former = new Set<string>();
  mine: Presence = {};
  mineAt = Date.now();
  others = new Map<string, Peer>();
  listeners = new Set<(peers: Peer[]) => void>();
  closed = false;
  unlisten: (() => void)[] = [];

  // Writing
  sending = false;
  dirty = false;
  writeBackoff = 0;
  writeTimer: ReturnType<typeof setTimeout> | undefined;
  heartbeat: ReturnType<typeof setInterval> | undefined;
  rejoining: Promise<void> | null = null;

  // Reading: a Realtime subscription, or polling (or both, briefly, while Realtime reconnects)
  client: LiveClient | null = null;
  sub: LiveSubscription | null = null;
  liveStatus = "";
  fellBack = false;
  renewTimer: ReturnType<typeof setTimeout> | undefined;
  watchdog: ReturnType<typeof setTimeout> | undefined;
  liveRetryTimer: ReturnType<typeof setTimeout> | undefined;
  liveRetryMs: number;
  polling = false;
  pollBusy = false;
  pollTimer: ReturnType<typeof setTimeout> | undefined;
  pollBackoff = 0;
  etag = "";

  constructor(code: string, opts: ApiRoomOptions) {
    this.code = code;
    this.opts = opts;
    this.liveRetryMs = opts.liveRetryMs ?? 30_000;
  }

  /** "Neon realtime" while live updates work; "game server" when the server only offers polling. */
  get kind() {
    if (!this.joined?.live) return "game server";
    return this.fellBack ? "game server (polling)" : "Neon realtime";
  }

  async start() {
    this.joined = await this.join();
    if (this.joined.live) await this.goLive(this.joined.live);
    else this.startPolling();
    this.heartbeat = setInterval(
      () => this.touch(),
      this.opts.heartbeatMs ?? this.joined.heartbeatMs ?? 20_000,
    );
    this.watchPage();
  }

  // ── Room ────────────────────────────────────────────────────────────────

  setPresence(patch: Presence) {
    if (this.closed) return;
    const next = { ...this.mine };
    for (const [k, v] of Object.entries(patch))
      if (v === null) delete next[k];
      else next[k] = v;
    this.mine = next;
    this.mineAt = Date.now();
    this.notify();
    this.dirty = true;
    this.flush();
  }
  onPeers(fn: (peers: Peer[]) => void) {
    this.listeners.add(fn);
    queueMicrotask(() => {
      if (this.listeners.has(fn)) fn(this.peers());
    });
    return () => {
      this.listeners.delete(fn);
    };
  }
  peers(): Peer[] {
    const me = { peer: this.joined.peer, isMe: true, presence: this.mine, updatedAt: this.mineAt };
    return [me, ...this.others.values()];
  }
  leave() {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.heartbeat);
    clearTimeout(this.writeTimer);
    clearTimeout(this.liveRetryTimer);
    this.stopPolling();
    this.dropLive();
    for (const off of this.unlisten) off();
    this.listeners.clear();
    this.call("leave", {}, true).catch(() => undefined);
  }

  // ── Server calls ────────────────────────────────────────────────────────

  async call<T>(op: string, extra: Record<string, unknown> = {}, keepalive = false): Promise<T> {
    const auth = op === "join" ? {} : { peer: this.joined.peer, token: this.joined.token };
    const doFetch = this.opts.fetch ?? globalThis.fetch.bind(globalThis);
    const res = await doFetch(`${this.opts.base ?? ""}/api/room`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ op, room: this.code, ...auth, ...extra }),
      keepalive,
    });
    if (!res.ok) throw new HttpError(res.status, `${op}: HTTP ${res.status}`);
    return (await res.json()) as T;
  }

  async join(): Promise<Joined> {
    for (let attempt = 1, wait = 400; ; attempt++, wait *= 3)
      try {
        return await this.call<Joined>("join");
      } catch (e) {
        if (attempt >= 3 || (e instanceof HttpError && e.status < 500)) throw e;
        await sleep(wait);
      }
  }

  /** After the server stops accepting our token (its secret changed): join again as a new peer. */
  rejoin(): Promise<void> {
    this.rejoining ??= this.join().then(
      (next) => {
        this.former.add(this.joined.peer);
        this.joined = { ...next, live: this.joined.live ?? next.live };
        this.rejoining = null;
        this.dirty = true;
        this.notify();
      },
      (e) => {
        this.rejoining = null;
        throw e;
      },
    );
    return this.rejoining;
  }

  // ── Writing ─────────────────────────────────────────────────────────────

  flush() {
    if (this.sending || this.closed || !this.dirty) return;
    this.sending = true;
    this.dirty = false;
    clearTimeout(this.writeTimer);
    this.call("put", { presence: this.mine }).then(
      () => {
        this.sending = false;
        this.writeBackoff = 0;
        this.flush();
      },
      async (e) => {
        this.sending = false;
        if (e instanceof HttpError && (e.status === 400 || e.status === 413)) {
          console.warn(`[questloom] the game server refused this presence (${e.message})`);
          return;
        }
        this.dirty = true;
        if (isAuthError(e)) await this.rejoin().catch(() => undefined);
        this.writeBackoff = Math.min(MAX_BACKOFF_MS, (this.writeBackoff || 250) * 2);
        this.writeTimer = setTimeout(() => this.flush(), this.writeBackoff);
      },
    );
  }

  /** Re-saves presence so the server doesn't take this peer for gone. */
  touch() {
    if (!Object.keys(this.mine).length) return;
    this.dirty = true;
    this.flush();
  }

  // ── Reading: Neon Realtime ──────────────────────────────────────────────

  async goLive(live: { url: string; query: SealedQuery }) {
    let client: LiveClient;
    try {
      client = await (this.opts.connect ?? connectRealtime)(live.url);
    } catch (e) {
      console.warn("[questloom] couldn't start Realtime; polling instead", e);
      this.fallBack();
      return;
    }
    if (this.closed) return client.close();
    const sub = client.subscribe(live.query);
    this.client = client;
    this.sub = sub;
    this.liveStatus = "connecting";
    this.armWatchdog(sub);
    sub.onChange((s) => this.onLive(sub, s));
    this.scheduleRenew(live.query.expiresAt);
  }

  onLive(sub: LiveSubscription, s: LiveSnapshot) {
    if (sub !== this.sub) return;
    this.liveStatus = s.status;
    if (s.status === "error") {
      const why = s.error?.code ?? s.error?.message ?? "error";
      console.warn(`[questloom] Realtime stopped (${why}); polling instead`);
      this.fallBack();
      return;
    }
    if (s.status === "live") {
      clearTimeout(this.watchdog);
      this.watchdog = undefined;
      this.fellBack = false;
      this.liveRetryMs = this.opts.liveRetryMs ?? 30_000;
      this.stopPolling();
    } else this.armWatchdog(sub);
    if (s.data) this.apply(s.data);
  }

  /** Polls if `sub` isn't live again soon; a reconnect shouldn't freeze the table. */
  armWatchdog(sub: LiveSubscription) {
    if (this.watchdog || this.polling) return;
    this.watchdog = setTimeout(() => {
      this.watchdog = undefined;
      if (this.sub === sub && this.liveStatus !== "live") this.startPolling();
    }, LIVE_WATCHDOG_MS);
  }

  scheduleRenew(expiresAt: number, delay = Math.max(250, expiresAt - Date.now() - RENEW_EARLY_MS)) {
    clearTimeout(this.renewTimer);
    this.renewTimer = setTimeout(() => void this.renew(), delay);
  }

  async renew() {
    const sub = this.sub;
    if (!sub || this.closed) return;
    let next: SealedQuery;
    try {
      next = (await this.call<{ query: SealedQuery }>("seal")).query;
    } catch (e) {
      if (isAuthError(e)) await this.rejoin().catch(() => undefined);
      if (this.sub === sub) this.scheduleRenew(0, RETRY_MS);
      return;
    }
    if (this.sub !== sub) return;
    this.scheduleRenew(next.expiresAt);
    sub.renew(next).catch(() => {
      if (this.sub === sub) this.fallBack();
    });
  }

  /** Realtime failed: poll, and try Realtime again later (backing off up to 5 minutes). */
  fallBack() {
    this.fellBack = true;
    this.dropLive();
    this.startPolling();
    clearTimeout(this.liveRetryTimer);
    this.liveRetryTimer = setTimeout(() => void this.retryLive(), this.liveRetryMs);
    this.liveRetryMs = Math.min(MAX_LIVE_RETRY_MS, this.liveRetryMs * 2);
  }

  async retryLive() {
    if (this.closed || this.sub || !this.joined.live) return;
    try {
      const { query } = await this.call<{ query: SealedQuery }>("seal");
      await this.goLive({ url: this.joined.live.url, query });
    } catch (e) {
      if (isAuthError(e)) await this.rejoin().catch(() => undefined);
      this.liveRetryTimer = setTimeout(() => void this.retryLive(), this.liveRetryMs);
      this.liveRetryMs = Math.min(MAX_LIVE_RETRY_MS, this.liveRetryMs * 2);
    }
  }

  dropLive() {
    clearTimeout(this.renewTimer);
    clearTimeout(this.watchdog);
    this.watchdog = undefined;
    const { sub, client } = this;
    this.sub = null;
    this.client = null;
    this.liveStatus = "";
    try {
      sub?.unsubscribe();
      client?.close();
    } catch {}
  }

  // ── Reading: polling ────────────────────────────────────────────────────

  startPolling() {
    if (this.polling || this.closed) return;
    this.polling = true;
    this.etag = "";
    void this.poll();
  }
  stopPolling() {
    this.polling = false;
    clearTimeout(this.pollTimer);
  }
  async poll() {
    if (!this.polling || this.closed || this.pollBusy) return;
    clearTimeout(this.pollTimer);
    this.pollBusy = true;
    try {
      const r = await this.call<{ etag: string; same?: boolean; peers?: RoomRow[] }>("list", {
        etag: this.etag,
      });
      if (!r.same && r.peers && this.polling) {
        this.etag = r.etag;
        this.apply(r.peers);
      }
      this.pollBackoff = 0;
    } catch (e) {
      if (isAuthError(e)) await this.rejoin().catch(() => undefined);
      this.pollBackoff = Math.min(MAX_BACKOFF_MS, (this.pollBackoff || 500) * 2);
    } finally {
      this.pollBusy = false;
    }
    if (!this.polling || this.closed) return;
    const ms = this.opts.pollMs ?? this.joined.pollMs ?? 700;
    const hidden = typeof document !== "undefined" && document.hidden;
    this.pollTimer = setTimeout(() => void this.poll(), this.pollBackoff || (hidden ? ms * 4 : ms));
  }

  // ── Shared ──────────────────────────────────────────────────────────────

  /** Replaces everyone else's presence with the server's rows; notifies only on a change. */
  apply(rows: readonly RoomRow[]) {
    const next = new Map<string, Peer>();
    for (const row of rows) {
      if (!row || typeof row.peer !== "string") continue;
      if (row.peer === this.joined.peer || this.former.has(row.peer)) continue;
      const presence = asPresence(row.presence);
      if (!presence) continue;
      const prev = this.others.get(row.peer);
      const same = prev && JSON.stringify(prev.presence) === JSON.stringify(presence);
      next.set(
        row.peer,
        same ? prev : { peer: row.peer, isMe: false, presence, updatedAt: Date.now() },
      );
    }
    const changed =
      next.size !== this.others.size ||
      [...next].some(([id, peer]) => this.others.get(id) !== peer);
    this.others = next;
    if (changed) this.notify();
  }

  notify() {
    if (this.closed) return;
    const peers = this.peers();
    for (const fn of this.listeners) fn(peers);
  }

  /** Phones lock and tabs close: catch up when visible again, and say goodbye on the way out. */
  watchPage() {
    if (typeof document === "undefined" || typeof window === "undefined") return;
    const onVisibility = () => {
      if (document.hidden) return;
      this.touch();
      if (this.sub) void this.renew();
      if (this.polling) void this.poll();
    };
    const onHide = () => {
      this.call("leave", {}, true).catch(() => undefined);
    };
    const onShow = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      this.dirty = true;
      this.flush();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onHide);
    window.addEventListener("pageshow", onShow);
    this.unlisten.push(
      () => document.removeEventListener("visibilitychange", onVisibility),
      () => window.removeEventListener("pagehide", onHide),
      () => window.removeEventListener("pageshow", onShow),
    );
  }
}

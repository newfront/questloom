// The game server's rooms: one Postgres row per peer holding its latest presence JSON, plus
// (optionally) Neon Realtime so browsers get changes pushed instead of polling for them.
// Everything is configured from environment variables; see .env.example.
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { createRealtime, rawSql } from "@neon/realtime/server";
import pg from "pg";
import {
  bundledPrompts,
  neonGateway,
  pgLimiter,
  type CallLimiter,
  type LlmGateway,
} from "./llm.js";

/** One peer's latest presence, as stored. */
export interface PeerRow {
  peer: string;
  presence: Record<string, unknown>;
  /** Server time of the peer's last write, in Unix milliseconds. */
  updatedAt: number;
}

/** Where rooms live. */
export interface RoomStore {
  /** Saves a peer's presence, and drops peers in the same room that have gone quiet. */
  put(room: string, peer: string, presenceJson: string): Promise<void>;
  remove(room: string, peer: string): Promise<void>;
  /** The room's peers that have written within the quiet window, ordered by peer. */
  list(room: string): Promise<PeerRow[]>;
  /** Drops the room's quiet peers, and the peers of rooms nobody has used for a day. */
  prune(room: string): Promise<void>;
}

/** A Neon Realtime capability: lets a browser subscribe to one query until `expiresAt`. */
export interface SealedRoomQuery {
  capability: string;
  queryFingerprint: string;
  expiresAt: number;
}

/** Seals each room's live query so browsers can subscribe to it through Neon Realtime. */
export interface LiveRooms {
  /** The Live SQL API endpoint that browsers connect to. */
  url: string;
  seal(room: string): Promise<SealedRoomQuery>;
}

export interface RoomBackend {
  /** Null when no database is configured: the API then reports that it has no rooms. */
  store: RoomStore | null;
  /** Null when Neon Realtime isn't configured: browsers poll instead. */
  live: LiveRooms | null;
  /** Signs peer tokens, so a peer can only write its own presence. */
  secret: string;
  pool?: pg.Pool;
  /** Null when Neon AI Gateway isn't configured: the offline storyteller writes the story. */
  llm?: LlmGateway | null;
  /** The only system prompts /api/llm accepts: the game's bundled skills. */
  prompts?: Set<string>;
  /** Caps /api/llm calls per visitor and per day; null without a database (local dev). */
  limiter?: CallLimiter | null;
}

export const PEERS_TABLE = "questloom_room_peers";
/** A peer that hasn't written for this long (heartbeats are every 20 s) has left. */
export const QUIET_SECONDS = 90;

/**
 * Run as one query, which Postgres runs as one transaction; the advisory lock serializes the
 * first requests of several instances, as concurrent `create … if not exists` can otherwise fail.
 */
export const SCHEMA_LOCK = "select pg_advisory_xact_lock(hashtext('questloom-schema'));";
const SCHEMA = `${SCHEMA_LOCK}
create table if not exists ${PEERS_TABLE} (
  room text not null,
  peer text not null,
  presence jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (room, peer)
);
create index if not exists ${PEERS_TABLE}_updated_at on ${PEERS_TABLE} (updated_at);`;

/** A RoomStore on any Postgres (local Docker, Testcontainers, Neon). Creates its table on first use. */
export function pgStore(pool: pg.Pool, quietSeconds = QUIET_SECONDS): RoomStore {
  let schema: Promise<unknown> | null = null;
  const query = async (text: string, values: unknown[]) => {
    schema ??= pool.query(SCHEMA).catch((e) => {
      schema = null;
      throw e;
    });
    await schema;
    return pool.query(text, values);
  };
  return {
    async put(room, peer, presenceJson) {
      await query(
        `with quiet as (
           delete from ${PEERS_TABLE}
           where room = $1 and peer <> $2 and updated_at < now() - make_interval(secs => $4)
         )
         insert into ${PEERS_TABLE} (room, peer, presence) values ($1, $2, $3::jsonb)
         on conflict (room, peer) do update set presence = excluded.presence, updated_at = now()`,
        [room, peer, presenceJson, quietSeconds],
      );
    },
    async remove(room, peer) {
      await query(`delete from ${PEERS_TABLE} where room = $1 and peer = $2`, [room, peer]);
    },
    async list(room) {
      const res = await query(
        `select peer, presence, (extract(epoch from updated_at) * 1000)::float8 as "updatedAt"
         from ${PEERS_TABLE}
         where room = $1 and updated_at > now() - make_interval(secs => $2)
         order by peer`,
        [room, quietSeconds],
      );
      return res.rows;
    },
    async prune(room) {
      await query(
        `delete from ${PEERS_TABLE}
         where (room = $1 and updated_at < now() - make_interval(secs => $2))
            or updated_at < now() - interval '1 day'`,
        [room, quietSeconds],
      );
    },
  };
}

/** The row shape browsers receive from the room's live query. */
export interface LiveRow {
  peer: string;
  presence: Record<string, unknown>;
}

/**
 * Seals `select peer, presence … where room = $1` per room. Sealing is local crypto, with no
 * network call. Leaving out `updated_at` means a heartbeat that changes nothing sends nothing.
 */
export function neonLive(opts: { url: string; secret: string; db: string }): LiveRooms {
  const realtime = createRealtime({ secret: opts.secret, db: opts.db });
  return {
    url: opts.url,
    seal: (room) =>
      realtime.seal({
        query: rawSql<LiveRow>(`select peer, presence from ${PEERS_TABLE} where room = $1`, [room]),
      }),
  };
}

/** "QXZK" → "ql-qxzk" (the same naming as the other room transports); null if unusable. */
export function roomKey(code: unknown): string | null {
  if (typeof code !== "string") return null;
  const c = code.toLowerCase().replace(/[^a-z0-9]/g, "");
  return c.length >= 1 && c.length <= 16 ? `ql-${c}` : null;
}

export const newPeerId = () => `p-${randomBytes(12).toString("base64url")}`;
const PEER_ID = /^p-[A-Za-z0-9_-]{16}$/;
export const isPeerId = (v: unknown): v is string => typeof v === "string" && PEER_ID.test(v);

export const peerToken = (secret: string, room: string, peer: string) =>
  createHmac("sha256", secret).update(`questloom-peer\n${room}\n${peer}`).digest("base64url");

export function checkPeerToken(secret: string, room: string, peer: string, token: unknown) {
  if (typeof token !== "string") return false;
  const want = Buffer.from(peerToken(secret, room, peer));
  const got = Buffer.from(token);
  return got.length === want.length && timingSafeEqual(got, want);
}

/** A short, stable hash of a room's rows, so pollers can skip unchanged results. */
export const rowsTag = (rows: PeerRow[]) =>
  createHash("sha256").update(JSON.stringify(rows)).digest("base64url").slice(0, 22);

/** The database name in a connection string ("…/neondb?sslmode=require" → "neondb"). */
function databaseName(url: string) {
  try {
    return decodeURIComponent(new URL(url).pathname.slice(1)) || undefined;
  } catch {
    return undefined;
  }
}

type Env = Record<string, string | undefined>;
const read = (env: Env, key: string) => env[key]?.trim() || undefined;

/**
 * Builds the game server from environment variables:
 * - `DATABASE_URL`: Postgres for room state (local Docker, or Neon's pooled connection string)
 * - `NEON_REALTIME_URL`, `NEON_REALTIME_SECRET`: push updates through Neon Realtime
 * - `NEON_REALTIME_DB`: database for sealed queries (default: the one in `DATABASE_URL`)
 * - `QUESTLOOM_ROOM_SECRET`: signs peer tokens (default: derived from the secrets above)
 * - `NEON_AI_GATEWAY_BASE_URL`, `NEON_AI_GATEWAY_TOKEN`: story writing through Neon AI Gateway
 * - `QUESTLOOM_LLM_MODEL`, `QUESTLOOM_LLM_QUICK_MODEL`: which catalog models it uses
 */
export function roomBackend(env: Env): RoomBackend {
  const databaseUrl = read(env, "DATABASE_URL");
  const realtimeUrl = read(env, "NEON_REALTIME_URL");
  const realtimeSecret = read(env, "NEON_REALTIME_SECRET");
  let pool: pg.Pool | undefined;
  if (databaseUrl) {
    pool = new pg.Pool({
      // Neon URLs say sslmode=require, which pg treats as verify-full; say so to skip its warning.
      connectionString: databaseUrl.replace("sslmode=require", "sslmode=verify-full"),
      max: 4,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 8_000,
    });
    // An idle client can drop (say, when Neon scales to zero); don't let that crash the server.
    pool.on("error", (e) => console.error(`[questloom] database connection: ${e.message}`));
  }
  const store = pool ? pgStore(pool) : null;
  let live: LiveRooms | null = null;
  if (store && realtimeUrl && realtimeSecret)
    try {
      const db = read(env, "NEON_REALTIME_DB") ?? databaseName(databaseUrl) ?? "neondb";
      live = neonLive({ url: realtimeUrl, secret: realtimeSecret, db });
    } catch (e) {
      // A mistyped secret shouldn't take the rooms down with it: they still work by polling.
      console.error(`[questloom] Realtime is off: ${e instanceof Error ? e.message : String(e)}`);
    }
  const root = read(env, "QUESTLOOM_ROOM_SECRET") ?? realtimeSecret ?? databaseUrl;
  const secret = root
    ? createHmac("sha256", root).update("questloom-room-tokens-v1").digest("base64url")
    : randomBytes(32).toString("base64url");
  const backend: RoomBackend = { store, live, secret, pool, llm: null, limiter: null };

  const gatewayUrl = read(env, "NEON_AI_GATEWAY_BASE_URL");
  const gatewayToken = read(env, "NEON_AI_GATEWAY_TOKEN");
  if (gatewayUrl && gatewayToken)
    try {
      backend.prompts = bundledPrompts();
      backend.llm = neonGateway({
        baseUrl: gatewayUrl,
        token: gatewayToken,
        models: {
          default: read(env, "QUESTLOOM_LLM_MODEL"),
          quick: read(env, "QUESTLOOM_LLM_QUICK_MODEL"),
        },
      });
      backend.limiter = pool ? pgLimiter(pool) : null;
    } catch (e) {
      // Without the skill files there's nothing safe to send: the offline storyteller takes over.
      console.error(
        `[questloom] story writing is off: ${e instanceof Error ? e.message : String(e)}`,
      );
      backend.llm = null;
    }
  return backend;
}

/** One line for logs: what kind of rooms this configuration serves. */
export const describeRooms = (b: RoomBackend) =>
  !b.store
    ? "off (set DATABASE_URL to enable them)"
    : b.live
      ? "Postgres + Neon Realtime"
      : "Postgres, polled (set NEON_REALTIME_URL and NEON_REALTIME_SECRET for push updates)";

/** One line for logs: who writes the story. */
export const describeStoryteller = (b: RoomBackend) =>
  b.llm
    ? `${b.llm.label} (stories: ${b.llm.models.default}, narration: ${b.llm.models.quick}${b.limiter ? "" : "; no call limits without DATABASE_URL"})`
    : "offline (set NEON_AI_GATEWAY_BASE_URL and NEON_AI_GATEWAY_TOKEN for Claude)";

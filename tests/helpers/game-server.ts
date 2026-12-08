import pg from "pg";
import { handleApi } from "../../server/api";
import { pgStore, type LiveRooms, type RoomBackend } from "../../server/rooms";

/** The game server's rooms on the test database (see tests/setup/postgres.ts). */
export function testBackend(url: string, live: LiveRooms | null = null) {
  const pool = new pg.Pool({ connectionString: url, max: 4 });
  return { store: pgStore(pool), live, secret: "test-secret", pool } satisfies RoomBackend;
}

/** A fetch() that calls the API in-process, as if it were deployed at http://questloom.test. */
export const fetchFrom =
  (backend: RoomBackend): typeof fetch =>
  async (input, init) =>
    handleApi(new Request(new URL(String(input), "http://questloom.test"), init), backend);

/** POSTs one /api/room operation; returns the status and parsed body. */
export async function roomOp(backend: RoomBackend, body: unknown) {
  const req = new Request("http://questloom.test/api/room", {
    method: "POST",
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  const res = await handleApi(req, backend);
  return { status: res.status, body: await res.json() };
}

/** A table code nobody else in this test run uses. */
let n = 0;
export const freshCode = () =>
  `T${process.pid.toString(36)}${Date.now().toString(36).slice(-3)}${(n++).toString(36)}`.toUpperCase();

/** Waits until `cond()` holds (checking every 10 ms), or fails after `timeout`. */
export async function until(cond: () => unknown, what: string, timeout = 4000) {
  const end = Date.now() + timeout;
  while (!cond()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}

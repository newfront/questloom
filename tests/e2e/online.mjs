// Online end-to-end test: plays the whole campaign through the game server, with the phone in its
// own browser profile. Postgres 18 runs in Docker (Testcontainers), and `vite preview` serves
// dist/ plus /api on port 4319 (one of the Realtime project's allowed origins). With --neon it
// reads .env.neon.local instead, so the rooms run on Neon Postgres with Neon Realtime.
//
// Usage: npm run test:e2e:online   |   npm run test:e2e:neon
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startPostgres } from "../helpers/postgres.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const neon = process.argv.includes("--neon");
const PORT = 4319;
const origin = `http://localhost:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const node = (args, env = {}) =>
  spawn(process.execPath, args, { cwd: root, env: { ...process.env, ...env }, stdio: "inherit" });

async function health(url, timeout = 30_000) {
  for (const end = Date.now() + timeout; ; await sleep(250)) {
    try {
      const res = await fetch(url);
      if (res.ok) return await res.json();
    } catch {}
    if (Date.now() > end) throw new Error(`no answer from ${url}`);
  }
}

async function main() {
  const pg = neon ? null : await startPostgres();
  if (!neon && !pg) throw new Error("the local game server needs Docker (or run with --neon)");
  // The container's URL overrides the .env files; blank Realtime settings keep Neon out of it.
  const env = pg ? { DATABASE_URL: pg.url, NEON_REALTIME_URL: "", NEON_REALTIME_SECRET: "" } : {};
  const vite = path.join(root, "node_modules/vite/bin/vite.js");
  const mode = neon ? ["--mode", "neon"] : [];
  const preview = node([vite, "preview", "--port", String(PORT), "--strictPort", ...mode], env);
  try {
    const { rooms } = await health(`${origin}/api/health`);
    const want = neon ? "neon" : "poll";
    if (rooms !== want)
      throw new Error(`the server's rooms are "${rooms}", not "${want}"; check .env.neon.local`);
    const smoke = node(["tests/e2e/smoke.mjs"], {
      E2E_URL: `${origin}/`,
      E2E_ROOMS: neon ? "Neon realtime" : "game server",
    });
    process.exitCode = await new Promise((resolve) =>
      smoke.on("exit", (code) => resolve(code ?? 1)),
    );
  } finally {
    preview.kill();
    await pg?.stop();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

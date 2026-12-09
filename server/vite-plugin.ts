// Serves the game server's /api routes from `vite` (dev) and `vite preview`, like the Vercel
// functions in api/ do in production. Configuration comes from the same variables, read from
// .env files for the current mode (`vite --mode neon` reads .env.neon.local) or the environment.
import type { IncomingMessage, ServerResponse } from "node:http";
import { loadEnv, type Plugin, type PreviewServer, type ViteDevServer } from "vite";
import { handleApi } from "./api.js";
import { describeRooms, describeStoryteller, roomBackend, type RoomBackend } from "./rooms.js";

export function questloomApi(): Plugin {
  let backend: RoomBackend | undefined;
  const mount = (server: ViteDevServer | PreviewServer) => {
    if (process.env.VITEST) return; // Vitest runs its own Vite server; tests call the API directly
    const { mode, envDir, root, logger } = server.config;
    const env = loadEnv(mode, typeof envDir === "string" ? envDir : root, "");
    const rooms = (backend ??= roomBackend(env));
    logger.info(`  questloom rooms: ${describeRooms(rooms)}`);
    logger.info(`  questloom storyteller: ${describeStoryteller(rooms)}`);
    server.httpServer?.on("close", () => {
      rooms.pool?.end().catch(() => undefined);
    });
    server.middlewares.use((req, res, next) => {
      if (!req.url?.startsWith("/api/")) return next();
      serve(req, res, rooms).catch(next);
    });
  };
  return { name: "questloom-api", configureServer: mount, configurePreviewServer: mount };
}

async function serve(req: IncomingMessage, res: ServerResponse, backend: RoomBackend) {
  const method = req.method ?? "GET";
  const chunks: Buffer[] = [];
  if (method !== "GET" && method !== "HEAD") for await (const chunk of req) chunks.push(chunk);
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers))
    if (value !== undefined) headers.set(key, Array.isArray(value) ? value.join(", ") : value);
  const request = new Request(`http://${req.headers.host ?? "localhost"}${req.url}`, {
    method,
    headers,
    body: chunks.length ? Buffer.concat(chunks) : undefined,
  });
  const response = await handleApi(request, backend);
  res.statusCode = response.status;
  response.headers.forEach((value, key) => res.setHeader(key, value));
  res.end(Buffer.from(await response.arrayBuffer()));
}

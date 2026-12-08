import { attachDatabasePool } from "@vercel/functions";
import { roomBackend, type RoomBackend } from "./rooms.js";

let backend: RoomBackend | undefined;

/** The deployment's rooms, configured from its environment variables (see .env.example). */
export function vercelBackend(): RoomBackend {
  if (!backend) {
    backend = roomBackend(process.env);
    // Fluid compute reuses instances: let Vercel release idle connections before suspending one.
    if (backend.pool) attachDatabasePool(backend.pool);
  }
  return backend;
}

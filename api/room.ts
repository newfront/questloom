// Vercel function: POST /api/room joins rooms and saves presence (see server/api.ts).
import { handleApi } from "../server/api.js";
import { vercelBackend } from "../server/vercel.js";

export function POST(request: Request) {
  return handleApi(request, vercelBackend());
}

// Vercel function: POST /api/llm writes story text through Neon AI Gateway (see server/api.ts).
import { handleApi } from "../server/api.js";
import { vercelBackend } from "../server/vercel.js";

export function POST(request: Request) {
  return handleApi(request, vercelBackend());
}

// Vercel function: GET /api/health tells the page which rooms this deployment offers.
import { handleApi } from "../server/api.js";
import { vercelBackend } from "../server/vercel.js";

export function GET(request: Request) {
  return handleApi(request, vercelBackend());
}

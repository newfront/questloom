import { ProviderError, type LlmProvider } from "./types";

/** The claude.ai artifact `sample` capability (shape inferred from how Questloom calls it). */
type ArtifactSample = (
  input: string,
  opts: {
    modelTier?: string;
    signal?: AbortSignal;
    cache?: boolean;
    onText?: (chunk: { text: string }) => void;
  },
) => Promise<{ text: string }>;

/**
 * Claude via the claude.ai artifact runtime. Calls run on the VIEWER's Claude account and
 * ask for consent on first use, so call only from a player action ("Weave the story").
 */
export function artifactSampleProvider(sample: ArtifactSample): LlmProvider {
  return {
    id: "claude-artifact",
    label: "Claude (your claude.ai account)",
    async complete(req) {
      const input = `${req.system}\n\n---\n\n${req.user}`;
      try {
        return (
          await sample(input, {
            modelTier: req.tier,
            signal: req.signal,
            cache: false,
            onText: req.onText ? ({ text }) => req.onText(text) : undefined,
          })
        ).text;
      } catch (e) {
        const err = e;
        throw new ProviderError(
          err.code ?? "upstream_error",
          err.message ?? "Claude call failed",
          err.text,
        );
      }
    },
  };
}
/**
 * The game server's POST /api/llm (server/api.ts, on Vercel through Neon AI Gateway). The
 * server holds the credential, picks the model for the tier, and asks for JSON structured
 * output where the model supports it. `label` names the model, as /api/health reports it.
 */
export function serverProvider(baseUrl = "", label = "Claude (Questloom server)"): LlmProvider {
  return {
    id: "server",
    label,
    async complete(req) {
      const res = await fetch(`${baseUrl}/api/llm`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          system: req.system,
          user: req.user,
          tier: req.tier,
          schema: req.schema,
          maxTokens: req.maxTokens,
        }),
        signal: req.signal,
      });
      if (!res.ok)
        throw new ProviderError(`http_${res.status}`, await res.text().catch(() => res.statusText));
      const body = await res.json();
      if (typeof body.text !== "string")
        throw new ProviderError("bad_response", "Server reply had no text");
      req.onText?.(body.text);
      return body.text;
    },
  };
}
/** What GET /api/health reports. */
export interface ServerStatus {
  up: boolean;
  /** A storyteller model is available through POST /api/llm. */
  llm: boolean;
  /** Its name for the host screen, e.g. "Claude Sonnet 5.5 · Neon AI Gateway". */
  llmLabel?: string;
  /**
   * The server's rooms: "neon" (Neon Realtime) or "poll" for POST /api/room, null for none.
   * Undefined means a server that predates the field: the original WebSocket relay at /ws.
   */
  rooms?: string | null;
}

/** Detects the optional server (GET /api/health): `up` enables rooms, `llm` enables Claude. */
export async function serverStatus(baseUrl = ""): Promise<ServerStatus> {
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 1500);
    const res = await fetch(`${baseUrl}/api/health`, { signal: ctl.signal });
    clearTimeout(t);
    if (!res.ok) return { up: false, llm: false };
    const body = await res.json();
    const rooms = !("rooms" in body)
      ? undefined
      : typeof body.rooms === "string"
        ? body.rooms
        : null;
    const llmLabel = typeof body.llmLabel === "string" ? body.llmLabel.slice(0, 80) : undefined;
    return { up: body.ok === true, llm: !!body.llm, llmLabel, rooms };
  } catch {
    return { up: false, llm: false };
  }
}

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
 * The optional Questloom server (`npm run server`): POST /api/llm. The server holds the
 * Anthropic API key, picks the model for the tier, and applies JSON structured outputs.
 */
export function serverProvider(baseUrl = ""): LlmProvider {
  return {
    id: "server",
    label: "Claude (Questloom server)",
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
  /** Claude is available through POST /api/llm. */
  llm: boolean;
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
    return { up: body.ok === true, llm: !!body.llm, rooms };
  } catch {
    return { up: false, llm: false };
  }
}

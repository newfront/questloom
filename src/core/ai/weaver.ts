import { buildDigest } from "../campaign/digest";
import { offlineStoryline } from "../campaign/offline";
import { DCS, STORYLINE_JSON_SCHEMA } from "../campaign/schema";
import { extractJson, hasMajorIssues, normalizeStoryline } from "../campaign/validate";
import { SKILL_NAMES } from "../rules/types";

function skillBody(markdown) {
  return markdown.replace(/^---[\s\S]*?---\s*/, "").trim();
}
function weavePrompt(bp) {
  return [
    "## Campaign digest",
    JSON.stringify(buildDigest(bp)),
    "",
    "## Output JSON Schema",
    JSON.stringify(STORYLINE_JSON_SCHEMA),
    "",
    "Write the storyline now. Reply with only the JSON object.",
  ].join("\n");
}
export async function weaveStory(bp, provider, opts) {
  const t0 = Date.now();
  const fallback = offlineStoryline(bp);
  if (!provider)
    return { story: fallback, source: "offline", issues: [], attempts: 0, ms: Date.now() - t0 };
  const system = skillBody(opts.skill);
  const user = weavePrompt(bp);
  let attempts = 0;
  let lastText = "";
  try {
    opts.onProgress?.("thinking");
    attempts++;
    lastText = await provider.complete({
      system,
      user,
      tier: opts.tier ?? "default",
      schema: STORYLINE_JSON_SCHEMA,
      signal: opts.signal,
      maxTokens: 8000,
      onText: (t) => opts.onProgress?.("writing", t.length),
    });
    opts.onProgress?.("checking");
    let { story, issues } = normalizeStoryline(extractJson(lastText), bp, fallback);
    if (hasMajorIssues(issues)) {
      opts.onProgress?.("repairing");
      attempts++;
      const problems = issues
        .filter((i) => i.severity === "major")
        .map((i) => `- ${i.path}: ${i.problem}`)
        .join("\n");
      const repairUser = `${user}\n\n## Your previous reply\n${lastText.slice(0, 12000)}\n\n## Problems to fix\n${problems}\n\nReturn the complete corrected JSON object only.`;
      lastText = await provider.complete({
        system,
        user: repairUser,
        tier: opts.tier ?? "default",
        schema: STORYLINE_JSON_SCHEMA,
        signal: opts.signal,
        maxTokens: 8000,
      });
      ({ story, issues } = normalizeStoryline(extractJson(lastText), bp, fallback));
    }
    return { story, source: "llm", providerId: provider.id, issues, attempts, ms: Date.now() - t0 };
  } catch (e) {
    const err = e;
    if (err.code === "cancelled" || opts.signal?.aborted) throw e;
    return {
      story: fallback,
      source: "offline",
      issues: [],
      attempts,
      ms: Date.now() - t0,
      error: err.message ?? String(e),
    };
  }
}
/** One to three sentences for a resolved event; null when unavailable (caller shows `scripted`). */
export async function narrate(provider, skill, event, context, timeoutMs = 9000) {
  if (!provider) return null;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const parsed = extractJson(
      await provider.complete({
        system: skillBody(skill),
        tier: "quick",
        signal: ctl.signal,
        maxTokens: 300,
        user:
          JSON.stringify({ mode: "narrate", event, context }) +
          '\nReply with only {"text": "..."}.',
      }),
    );
    const out = typeof parsed?.text === "string" ? parsed.text.trim() : "";
    return out && out.length <= 400 ? out : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
/** Turns a player's free-text action into a skill check (or a polite refusal). */
export async function interpretAction(provider, skill, payload) {
  if (!provider) return null;
  const action = payload.action.replace(/[\u0000-\u001f]/g, " ").slice(0, 160);
  try {
    const r = extractJson(
      await provider.complete({
        system: skillBody(skill),
        tier: "quick",
        maxTokens: 400,
        user:
          JSON.stringify({
            mode: "interpret",
            action,
            hero: payload.hero,
            scene: payload.scene,
            rules: { skills: SKILL_NAMES, dcs: [...DCS] },
          }) + "\nReply with only the JSON object.",
      }),
    );
    if (!r || typeof r !== "object") return null;
    if (r.allowed === false)
      return {
        allowed: false,
        reason: String(r.reason ?? "That is not possible here.").slice(0, 200),
      };
    const skillName = SKILL_NAMES.find(
      (s) => s.toLowerCase() === String(r.skill ?? "").toLowerCase(),
    );
    const dc = Math.max(8, Math.min(20, Math.round(Number(r.dc))));
    if (!skillName || !Number.isFinite(dc)) return null;
    return {
      allowed: true,
      skill: skillName,
      dc,
      label: String(r.label ?? action).slice(0, 60),
      success: String(r.success ?? "It works.").slice(0, 320),
      failure: String(r.failure ?? "It goes wrong.").slice(0, 320),
    };
  } catch {
    return null;
  }
}

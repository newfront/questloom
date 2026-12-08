import { OVERUSED_NAMES } from "../data/story";
import { SKILL_NAMES } from "../rules/types";
import { LIMITS } from "./schema";

/**
 * Validate and repair an LLM storyline against its Blueprint. Code is the authority on
 * structure: ids, names, scene order and encounter contents always come from the
 * Blueprint. Missing or malformed prose is patched from the offline story, so the result
 * is always playable. The issue list feeds the repair prompt and telemetry.
 */
const isObj = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const clip = (s, n) => (s.length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, "") + "…" : s);
/** Tolerant JSON extraction: whole text, a fenced block, or the outermost {...}. */
export function extractJson(text) {
  const tryParse = (s) => {
    try {
      return JSON.parse(s);
    } catch {
      return;
    }
  };
  const whole = tryParse(text.trim());
  if (whole !== undefined) return whole;
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) {
    const f = tryParse(fence[1]);
    if (f !== undefined) return f;
  }
  const a = text.indexOf("{");
  const b = text.lastIndexOf("}");
  if (a >= 0 && b > a) return tryParse(text.slice(a, b + 1));
}
function scrubNames(s, replacement) {
  let out = s;
  for (const n of OVERUSED_NAMES) out = out.replace(new RegExp(`\\b${n}\\b`, "g"), replacement);
  return out;
}
function skillOf(v) {
  if (typeof v !== "string") return null;
  return SKILL_NAMES.find((s) => s.toLowerCase() === v.trim().toLowerCase()) ?? null;
}
function clampDc(v) {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  if (!Number.isFinite(n)) return null;
  return Math.max(8, Math.min(20, Math.round(n)));
}
export function normalizeStoryline(raw, bp, fallback) {
  const issues = [];
  const r = isObj(raw) ? raw : {};
  if (!isObj(raw))
    issues.push({ path: "$", problem: "reply was not a JSON object", severity: "major" });
  const text = (v, path, limit, fb, required = true) => {
    if (typeof v === "string" && v.trim()) {
      const t = v.trim();
      if (t.length > limit)
        issues.push({
          path,
          problem: `longer than ${limit} characters (trimmed)`,
          severity: "patched",
        });
      return scrubNames(clip(t, limit), "the stranger");
    }
    if (required) issues.push({ path, problem: "missing or empty", severity: "patched" });
    return fb;
  };
  const v = isObj(r.villain) ? r.villain : {};
  const villain = {
    name: bp.villain.name,
    motive: text(v.motive, "villain.motive", LIMITS.npcField, fallback.villain.motive),
    method: text(v.method, "villain.method", LIMITS.npcField, fallback.villain.method),
    secret: text(v.secret, "villain.secret", LIMITS.npcField, fallback.villain.secret),
    taunts:
      Array.isArray(v.taunts) &&
      v.taunts.filter((t) => typeof t === "string" && t.trim()).length >= 2
        ? v.taunts
            .filter((t) => typeof t === "string" && t.trim())
            .slice(0, 4)
            .map((t) => clip(t.trim(), LIMITS.taunt))
        : (issues.push({
            path: "villain.taunts",
            problem: "need 2-4 short taunts",
            severity: "patched",
          }),
          fallback.villain.taunts),
  };
  if (typeof v.name === "string" && v.name.trim() && v.name.trim() !== bp.villain.name)
    issues.push({
      path: "villain.name",
      problem: `must be exactly "${bp.villain.name}"`,
      severity: "patched",
    });
  const rawNpcs = Array.isArray(r.npcs) ? r.npcs.filter(isObj) : [];
  const npcs = bp.npcs.map((n, i) => {
    const got = rawNpcs.find((x) => x.id === n.id) ?? rawNpcs[i] ?? {};
    const fb = fallback.npcs.find((x) => x.id === n.id) ?? fallback.npcs[i];
    if (!rawNpcs.some((x) => x.id === n.id))
      issues.push({ path: `npcs.${n.id}`, problem: "missing NPC entry", severity: "patched" });
    return {
      id: n.id,
      name: n.name,
      look: text(got.look, `npcs.${n.id}.look`, LIMITS.npcField, fb.look),
      want: text(got.want, `npcs.${n.id}.want`, LIMITS.npcField, fb.want),
      secret: text(got.secret, `npcs.${n.id}.secret`, LIMITS.npcField, fb.secret),
      voice: text(got.voice, `npcs.${n.id}.voice`, LIMITS.npcField, fb.voice),
    };
  });
  const rawClues = Array.isArray(r.clues) ? r.clues.filter(isObj) : [];
  const clues = bp.clues.map((c, i) => {
    const got = rawClues.find((x) => x.id === c.id) ?? {};
    return { id: c.id, text: text(got.text, `clues.${c.id}`, LIMITS.clue, fallback.clues[i].text) };
  });
  const rawScenes = Array.isArray(r.scenes) ? r.scenes.filter(isObj) : [];
  let missingScenes = 0;
  const scenes = bp.scenes.map((s, i) => {
    const fb = fallback.scenes[i];
    const got = rawScenes.find((x) => x.id === s.id);
    if (!got) {
      missingScenes++;
      issues.push({ path: `scenes.${s.id}`, problem: "missing scene", severity: "major" });
      return fb;
    }
    const p = `scenes.${s.id}`;
    const scene = {
      id: s.id,
      title: text(got.title, `${p}.title`, LIMITS.title, fb.title),
      readAloud: text(got.readAloud, `${p}.readAloud`, LIMITS.readAloud, fb.readAloud),
      objective: text(got.objective, `${p}.objective`, LIMITS.objective, fb.objective),
      combatIntro:
        s.kind === "combat" || s.kind === "boss"
          ? text(got.combatIntro, `${p}.combatIntro`, LIMITS.combatIntro, fb.combatIntro)
          : "",
      terrain:
        s.kind === "combat" || s.kind === "boss"
          ? text(got.terrain, `${p}.terrain`, LIMITS.terrain, fb.terrain)
          : "",
      approaches: [],
    };
    if (s.kind === "social" || s.kind === "explore") {
      const rawApproaches = Array.isArray(got.approaches) ? got.approaches.filter(isObj) : [];
      const approaches = [];
      rawApproaches.slice(0, 3).forEach((a, j) => {
        const skill = skillOf(a.skill);
        const dc = clampDc(a.dc);
        if (!skill || dc === null) {
          issues.push({
            path: `${p}.approaches[${j}]`,
            problem: `invalid skill or dc (${String(a.skill)}, ${String(a.dc)})`,
            severity: "patched",
          });
          return;
        }
        approaches.push({
          id: `${s.id}a${approaches.length + 1}`,
          label: text(
            a.label,
            `${p}.approaches[${j}].label`,
            LIMITS.label,
            fb.approaches[j]?.label ?? "Try something",
          ),
          skill,
          dc,
          success: text(
            a.success,
            `${p}.approaches[${j}].success`,
            LIMITS.outcome,
            fb.approaches[j]?.success ?? "It works.",
          ),
          failure: text(
            a.failure,
            `${p}.approaches[${j}].failure`,
            LIMITS.outcome,
            fb.approaches[j]?.failure ?? "It goes wrong.",
          ),
        });
      });
      while (approaches.length < 2 && fb.approaches[approaches.length]) {
        issues.push({
          path: `${p}.approaches`,
          problem: "need 2-3 approaches",
          severity: "patched",
        });
        approaches.push({
          ...fb.approaches[approaches.length],
          id: `${s.id}a${approaches.length + 1}`,
        });
      }
      scene.approaches = approaches;
    }
    return scene;
  });
  const e = isObj(r.epilogue) ? r.epilogue : {};
  const threads = Array.isArray(r.threads)
    ? r.threads
        .filter((t) => typeof t === "string" && !!t.trim())
        .slice(0, 3)
        .map((t) => clip(t, LIMITS.thread))
    : [];
  if (threads.length === 0)
    issues.push({ path: "threads", problem: "need 1-3 future story threads", severity: "patched" });
  const story = {
    title: text(r.title, "title", LIMITS.title, fallback.title),
    logline: text(r.logline, "logline", LIMITS.logline, fallback.logline),
    hook: text(r.hook, "hook", LIMITS.hook, fallback.hook),
    villain,
    npcs,
    clues,
    scenes,
    epilogue: {
      victory: text(e.victory, "epilogue.victory", LIMITS.epilogue, fallback.epilogue.victory),
      defeat: text(e.defeat, "epilogue.defeat", LIMITS.epilogue, fallback.epilogue.defeat),
    },
    threads: threads.length ? threads : fallback.threads,
  };
  if (missingScenes > bp.scenes.length / 2)
    issues.push({ path: "scenes", problem: "most scenes missing", severity: "major" });
  return { story, issues };
}
export function hasMajorIssues(issues) {
  return issues.some((i) => i.severity === "major");
}

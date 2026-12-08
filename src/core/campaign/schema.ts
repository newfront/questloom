import { SKILL_NAMES } from "../rules/types";

/**
 * The Storyline: the only part of a campaign an LLM writes. It is prose keyed to the
 * Blueprint's ids. The JSON Schema below is written to fit structured-output limits
 * (every field required, no unions, no length/size keywords; semantic rules are checked
 * in code by validate.ts instead).
 */
export const DCS = [10, 12, 13, 15, 18, 20];
/** Soft limits enforced by validate.ts (characters). */
export const LIMITS = {
  title: 70,
  logline: 220,
  hook: 700,
  readAloud: 600,
  objective: 160,
  label: 60,
  outcome: 320,
  npcField: 220,
  clue: 220,
  taunt: 140,
  epilogue: 600,
  thread: 180,
  combatIntro: 320,
  terrain: 160,
};
const str = { type: "string" };
const obj = (required, properties) => ({
  type: "object",
  additionalProperties: false,
  required,
  properties,
});
export const STORYLINE_JSON_SCHEMA = obj(
  ["title", "logline", "hook", "villain", "npcs", "clues", "scenes", "epilogue", "threads"],
  {
    title: str,
    logline: str,
    hook: str,
    villain: obj(["name", "motive", "method", "secret", "taunts"], {
      name: str,
      motive: str,
      method: str,
      secret: str,
      taunts: { type: "array", items: str },
    }),
    npcs: {
      type: "array",
      items: obj(["id", "name", "look", "want", "secret", "voice"], {
        id: str,
        name: str,
        look: str,
        want: str,
        secret: str,
        voice: str,
      }),
    },
    clues: { type: "array", items: obj(["id", "text"], { id: str, text: str }) },
    scenes: {
      type: "array",
      items: obj(
        ["id", "title", "readAloud", "objective", "approaches", "combatIntro", "terrain"],
        {
          id: str,
          title: str,
          readAloud: str,
          objective: str,
          combatIntro: str,
          terrain: str,
          approaches: {
            type: "array",
            items: obj(["id", "label", "skill", "dc", "success", "failure"], {
              id: str,
              label: str,
              skill: { type: "string", enum: SKILL_NAMES },
              dc: { type: "integer", enum: [...DCS] },
              success: str,
              failure: str,
            }),
          },
        },
      ),
    },
    epilogue: obj(["victory", "defeat"], { victory: str, defeat: str }),
    threads: { type: "array", items: str },
  },
);

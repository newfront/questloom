/** Game phases, in play order. */
export type Phase = "lobby" | "weaving" | "briefing" | "scene" | "combat" | "epilogue";

/** [heroId, first name, hp, max hp, claiming peer ("" when unclaimed), flags: d downed, x out, w waiting] */
export type HeroRow = [
  id: string,
  name: string,
  hp: number,
  maxHp: number,
  peer: string,
  flags: string,
];
/** [actionId, icon, short label, usable 1/0, target kind, attack rolls (d20s to roll by hand)] */
export type ActRow = [
  id: string,
  icon: string,
  label: string,
  usable: 0 | 1,
  target: string,
  d20?: number,
];
/** [combatantId, short name, hp] */
export type UnitRow = [id: string, name: string, hp: number];

/**
 * The host's public table state, published as presence `{ h: HostView }`. Keys are short because
 * the whole object must fit a ~3.9 KB presence budget (see fitView).
 */
export interface HostView {
  v: 1;
  code: string;
  ph: Phase;
  title: string;
  heroes: HeroRow[];
  /** [doom, max] once the campaign is woven */
  doom?: [number, number];
  /** Lobby only: [slot, value name, locked 1/0] */
  seed?: [slot: string, name: string, locked: 0 | 1][];
  /** Lobby only: heroes nobody has claimed yet */
  roster?: string[];
  msg?: string;
  /** Scene vote: scene id, question, options [id, label], tally by option id */
  vote?: { id: string; q: string; o: [id: string, label: string][]; n: Record<string, number> };
  /** 1 when phones may propose free-text actions */
  free?: 1;
  check?: { hero: string; skill: string; dc: number; nat: number; total: number; ok: 0 | 1 };
  /**
   * A check waiting for a d20 rolled at the table: the hero's id and first name, the skill, the
   * DC, and the mode (roll two and keep the higher for "advantage", the lower for "disadvantage").
   */
  ask?: { hero: string; name: string; skill: string; dc: number; mode: string };
  turn?: {
    r: number;
    wait: string[];
    acts: Record<string, ActRow[]>;
    foes: UnitRow[];
    allies: UnitRow[];
    intents: string[];
  };
}

/**
 * What a phone publishes as presence `{ p: PlayerPresence }`. Commands carry a sequence number so
 * the host applies each one once, however often presence is re-sent.
 */
export interface PlayerPresence {
  table: string;
  name: string;
  hero?: string;
  ready?: 0 | 1;
  vote?: [sceneId: string, optionId: string];
  /** `naturals`: d20s rolled at the table for the action's attack rolls (ActRow d20). */
  act?: [seq: number, heroId: string, actionId: string, targetId?: string, naturals?: number[]];
  /** 1 when this player rolls real dice: checks wait for their d20 (`roll`). */
  dice?: 1;
  /** The d20 rolled at the table for the check in HostView `ask`; 0 lets the game roll it. */
  roll?: [seq: number, natural: number];
  reroll?: [seq: number, slot: string];
  free?: [seq: number, text: string];
}

function sizeOf(obj: unknown) {
  return new TextEncoder().encode(JSON.stringify(obj)).length;
}
const INVISIBLE =
  /[\u0000-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;
/** Strips control and invisible characters from every string (storyline text comes from an LLM). */
function scrub(value: any): any {
  if (typeof value === "string") return value.replace(INVISIBLE, "");
  if (Array.isArray(value)) return value.map(scrub);
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) if (v !== undefined) out[k] = scrub(v);
    return out;
  }
  return value;
}
/** Shrinks a HostView until it fits the presence budget (drops the least important fields first). */
export function fitView(view: HostView): HostView {
  let v: HostView = scrub({ ...view });
  if (sizeOf({ h: v }) <= 3900) return v;
  if (v.msg) v = { ...v, msg: v.msg.slice(0, 160) };
  if (sizeOf({ h: v }) <= 3900) return v;
  if (v.turn) v = { ...v, turn: { ...v.turn, intents: v.turn.intents.slice(0, 2) } };
  if (v.turn && sizeOf({ h: v }) > 3900) {
    const acts: Record<string, ActRow[]> = {};
    for (const [hero, list] of Object.entries(v.turn.acts))
      acts[hero] = list.map(([id, icon, label, usable, target, d20]): ActRow => [
        id,
        icon,
        label.slice(0, 12),
        usable,
        target,
        d20,
      ]);
    v = { ...v, turn: { ...v.turn, acts } };
  }
  if (sizeOf({ h: v }) > 3900) v = { ...v, msg: undefined, roster: undefined };
  return v;
}
/** Untrusted text from other participants: strip control/format characters and clamp. */
export function cleanText(s: unknown, max: number): string {
  if (typeof s !== "string") return "";
  return s
    .replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁠-⁯]/g, "")
    .trim()
    .slice(0, max);
}

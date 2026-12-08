import { BOSS_BY_ID } from "../data/bosses";
import { DIMENSION_BY_ID, DIMENSIONS } from "../data/dimensions";
import { FACTION_BY_ID, FACTIONS } from "../data/factions";
import { HEROES } from "../data/heroes";
import { LENGTH_BY_ID, LENGTHS, TONE_BY_ID, TONES, TWIST_BY_ID, TWISTS } from "../data/story";
import { WORLD_BY_ID, WORLDS } from "../data/worlds";
import { createRng, freshSeed, makeSeedCode, normalizeSeedCode } from "../rng";

/** One designer slot: the chosen catalog id, whether it is locked, and how often it was rerolled. */
export interface SlotState {
  id: string;
  locked: boolean;
  rerolls: number;
}

/** The Campaign Designer's state; a share code serializes exactly this. */
export interface CampaignSeed {
  code: string;
  slots: Record<string, SlotState>;
  heroIds: string[];
  level: number;
}

/**
 * The Campaign Seed: the group's randomized selections. Every slot is derived from
 * (seed code, slot, reroll count), so a shared code reproduces the exact table, and
 * rerolling one slot never disturbs another. Slots can be locked before "Reroll all".
 */
export const SLOT_IDS = ["world", "dimension", "faction", "boss", "tone", "twist", "length"];
export const SLOT_LABELS = {
  world: "World",
  dimension: "Dimension",
  faction: "Enemies",
  boss: "Boss",
  tone: "Tone",
  twist: "Twist",
  length: "Length",
};
function options(slot, state) {
  switch (slot) {
    case "world":
      return WORLDS.map((w) => w.id);
    case "dimension":
      return DIMENSIONS.map((d) => d.id);
    case "faction":
      return FACTIONS.map((f) => f.id);
    case "boss": {
      const faction = FACTION_BY_ID[state.slots?.faction?.id ?? ""];
      return faction ? faction.bossIds : Object.keys(BOSS_BY_ID);
    }
    case "tone":
      return TONES.map((t) => t.id);
    case "twist":
      return TWISTS.map((t) => t.id);
    case "length":
      return LENGTHS.map((l) => l.id);
  }
}
/** Weighting: the plain Waking World is common for first sessions; standard length is the default. */
function weightFor(slot, id) {
  if (slot === "dimension") return id === "waking-world" ? 3 : 1;
  if (slot === "length") return id === "standard" ? 4 : id === "quick" ? 2 : 1;
  return 1;
}
function roll(code: string, slot: string, rerolls: number, state: CampaignSeed, avoid?: string) {
  const opts = options(slot, state);
  if (opts.length === 0) throw new Error(`No options for ${slot}`);
  for (let i = 0; i < 8; i++) {
    const pick = createRng(`${code}|${slot}|${rerolls}|${i}`).weighted(opts, (id) =>
      weightFor(slot, id),
    );
    if (pick !== avoid || opts.length === 1) return pick;
  }
  return opts.find((o) => o !== avoid) ?? opts[0];
}
export function createSeed(
  code?: string,
  opts: { heroIds?: string[]; level?: number } = {},
): CampaignSeed {
  const finalCode = code ? normalizeSeedCode(code) : makeSeedCode(createRng(freshSeed()));
  const state: CampaignSeed = {
    code: finalCode,
    slots: {},
    heroIds: opts.heroIds ?? defaultParty(finalCode),
    level: opts.level ?? 3,
  };
  for (const slot of SLOT_IDS)
    state.slots[slot] = { id: roll(finalCode, slot, 0, state), locked: false, rerolls: 0 };
  return state;
}
function defaultParty(code, size = 4) {
  const rng = createRng(`${code}|party`);
  const pools = [
    ["kael", "valka", "korr"],
    ["hilde", "lio", "moraga"],
    ["pip", "teyra", "vesper"],
    ["fenwick", "moraga", "vesper", "lio"],
  ];
  const out = [];
  for (const pool of pools) {
    const pick = rng.shuffle(pool).find((id) => !out.includes(id));
    if (pick) out.push(pick);
  }
  return out.slice(0, size).filter((id) => HEROES.some((h) => h.id === id));
}
export function rerollSlot(state, slot) {
  const cur = state.slots[slot];
  if (cur.locked) return state;
  const next = { ...state, slots: { ...state.slots } };
  const rerolls = cur.rerolls + 1;
  next.slots[slot] = { id: roll(state.code, slot, rerolls, next, cur.id), locked: false, rerolls };
  if (slot === "faction") fixBoss(next);
  return next;
}
export function rerollUnlocked(state) {
  let next = state;
  for (const slot of SLOT_IDS)
    if (!state.slots[slot].locked && slot !== "boss") next = rerollSlot(next, slot);
  if (!next.slots.boss.locked) next = rerollSlot(next, "boss");
  return next;
}
export function toggleLock(state, slot) {
  return {
    ...state,
    slots: { ...state.slots, [slot]: { ...state.slots[slot], locked: !state.slots[slot].locked } },
  };
}
export function setSlot(state, slot, id) {
  if (!options(slot, state).includes(id)) return state;
  const next = { ...state, slots: { ...state.slots, [slot]: { ...state.slots[slot], id } } };
  if (slot === "faction") fixBoss(next);
  return next;
}
/** Keeps the boss compatible with the faction unless the boss is locked (then it's an "unlikely alliance"). */
function fixBoss(state) {
  const faction = FACTION_BY_ID[state.slots.faction.id];
  if (!faction || state.slots.boss.locked || faction.bossIds.includes(state.slots.boss.id)) return;
  state.slots.boss = {
    ...state.slots.boss,
    id: roll(state.code, "boss", state.slots.boss.rerolls, state),
  };
}
/** Compact, URL-safe share string: CODE.world.dimension.faction.boss.tone.twist.length.heroes.level */
export function toShareString(state) {
  return [
    state.code,
    ...SLOT_IDS.map((s) => state.slots[s].id),
    state.heroIds.join("+"),
    String(state.level),
  ].join(".");
}
export function fromShareString(input) {
  const parts = input.trim().split(".");
  if (parts.length !== SLOT_IDS.length + 3) return null;
  const [code, ...rest] = parts;
  const base = createSeed(code);
  let state = base;
  SLOT_IDS.forEach((slot, i) => {
    state = setSlot(state, slot, rest[i]);
  });
  const heroes = rest[SLOT_IDS.length].split("+").filter((id) => HEROES.some((h) => h.id === id));
  const level = Math.max(1, Math.min(20, Number(rest[SLOT_IDS.length + 1]) || 3));
  return { ...state, heroIds: heroes.length ? heroes : base.heroIds, level };
}
/** Display name and one-line description of a slot's value (for the designer cards). */
export function slotInfo(slot, id) {
  switch (slot) {
    case "world":
      return { name: WORLD_BY_ID[id]?.name ?? id, summary: WORLD_BY_ID[id]?.summary ?? "" };
    case "dimension":
      return { name: DIMENSION_BY_ID[id]?.name ?? id, summary: DIMENSION_BY_ID[id]?.summary ?? "" };
    case "faction":
      return { name: FACTION_BY_ID[id]?.name ?? id, summary: FACTION_BY_ID[id]?.summary ?? "" };
    case "boss":
      return { name: BOSS_BY_ID[id]?.name ?? id, summary: BOSS_BY_ID[id]?.blurb ?? "" };
    case "tone":
      return { name: TONE_BY_ID[id]?.name ?? id, summary: TONE_BY_ID[id]?.summary ?? "" };
    case "twist":
      return { name: TWIST_BY_ID[id]?.name ?? id, summary: TWIST_BY_ID[id]?.text ?? "" };
    case "length": {
      const l = LENGTH_BY_ID[id];
      return { name: l?.name ?? id, summary: l?.summary ?? "" };
    }
  }
}
/** Every option for a slot (for the "choose" menu), respecting the faction → boss constraint. */
export function slotOptions(state, slot) {
  return options(slot, state);
}

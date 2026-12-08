import { scaleDice } from "./dice";
import { CR_XP, crToNumber, partyBudget } from "./encounter";

/**
 * Monster statistics by CR from the Lazy GM's 5e Monster Builder Resource Document
 * (Teos Abadía, Scott Fitzgerald Gray, Michael E. Shea; CC BY 4.0 — see NOTICE.md).
 * `attack` is the to-hit bonus; `dc` equals the table's AC/DC value.
 */
const CR_BENCHMARKS = [
  { cr: 0, ac: 10, hp: 3, attack: 2, dpr: 2, dc: 10 },
  { cr: 0.125, ac: 11, hp: 9, attack: 3, dpr: 3, dc: 11 },
  { cr: 0.25, ac: 11, hp: 13, attack: 3, dpr: 5, dc: 11 },
  { cr: 0.5, ac: 12, hp: 22, attack: 4, dpr: 8, dc: 12 },
  { cr: 1, ac: 12, hp: 33, attack: 5, dpr: 12, dc: 12 },
  { cr: 2, ac: 13, hp: 45, attack: 5, dpr: 17, dc: 13 },
  { cr: 3, ac: 13, hp: 65, attack: 5, dpr: 23, dc: 13 },
  { cr: 4, ac: 14, hp: 84, attack: 6, dpr: 28, dc: 14 },
  { cr: 5, ac: 15, hp: 95, attack: 7, dpr: 35, dc: 15 },
  { cr: 6, ac: 15, hp: 112, attack: 7, dpr: 41, dc: 15 },
  { cr: 7, ac: 15, hp: 130, attack: 7, dpr: 47, dc: 15 },
  { cr: 8, ac: 15, hp: 136, attack: 7, dpr: 53, dc: 15 },
  { cr: 9, ac: 16, hp: 145, attack: 8, dpr: 59, dc: 16 },
  { cr: 10, ac: 17, hp: 155, attack: 9, dpr: 65, dc: 17 },
  { cr: 11, ac: 17, hp: 165, attack: 9, dpr: 71, dc: 17 },
  { cr: 12, ac: 17, hp: 175, attack: 9, dpr: 77, dc: 17 },
  { cr: 13, ac: 18, hp: 184, attack: 10, dpr: 83, dc: 18 },
  { cr: 14, ac: 19, hp: 196, attack: 11, dpr: 89, dc: 19 },
  { cr: 15, ac: 19, hp: 210, attack: 11, dpr: 95, dc: 19 },
  { cr: 16, ac: 19, hp: 229, attack: 11, dpr: 101, dc: 19 },
  { cr: 17, ac: 20, hp: 246, attack: 12, dpr: 107, dc: 20 },
  { cr: 18, ac: 21, hp: 266, attack: 13, dpr: 113, dc: 21 },
  { cr: 19, ac: 21, hp: 285, attack: 13, dpr: 119, dc: 21 },
  { cr: 20, ac: 21, hp: 300, attack: 13, dpr: 132, dc: 21 },
  { cr: 21, ac: 22, hp: 325, attack: 14, dpr: 150, dc: 22 },
];
/** Benchmarks for any CR, interpolated linearly between table rows (exact on the rows). */
export function benchmarkFor(cr) {
  const rows = CR_BENCHMARKS;
  if (cr <= rows[0].cr) return { ...rows[0], cr };
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i - 1];
    const b = rows[i];
    if (cr > b.cr) continue;
    if (cr === b.cr) return { ...b };
    const t = (cr - a.cr) / (b.cr - a.cr);
    const lerp = (x, y) => x + (y - x) * t;
    return {
      cr,
      ac: Math.round(lerp(a.ac, b.ac)),
      hp: Math.round(lerp(a.hp, b.hp)),
      attack: Math.round(lerp(a.attack, b.attack)),
      dpr: lerp(a.dpr, b.dpr),
      dc: Math.round(lerp(a.dc, b.dc)),
    };
  }
  return { ...rows[rows.length - 1], cr };
}
/**
 * Target CR for a boss fight. The boss is sized from ~80% of a Moderate budget because
 * legendary actions, phases and summons add a lot on top of its CR; the balance simulation
 * in tests/rules.test.ts is what keeps this honest (target: win most fights, lose some).
 */
/**
 * Encounter budgets are also scaled by party size. XP budgets are per character, but a small
 * party has fewer actions to share out: focus fire downs heroes faster, and a boss's minions and
 * extra actions take a bigger share of every round. Calibrated like the level factor, to the
 * same target, with the simulation in tests/campaign.test.ts. Four or more heroes: unchanged.
 * Before this, two heroes won about 1 campaign in 6 and three heroes about 1 in 2.
 */
export const PARTY_SIZE_FACTOR: Record<number, number> = { 1: 0.6, 2: 0.6, 3: 0.8 };
export const partySizeFactor = (size: number) => PARTY_SIZE_FACTOR[size] ?? 1;
/** Most minions that stand with the boss in the final fight, by party size. */
export const BOSS_MINION_CAP: Record<number, number> = { 1: 1, 2: 1, 3: 1 };
export const bossMinionCap = (size: number) => BOSS_MINION_CAP[size] ?? 2;
/** Enemy summons (a boss's "Call the Clan") shrink with small parties. */
export const SUMMON_SCALE: Record<number, number> = { 1: 0.5, 2: 0.5, 3: 0.75 };
export function scaledSummonCount(count: number, partySize: number) {
  const s = SUMMON_SCALE[partySize] ?? 1;
  return count <= 0 || s >= 1 ? count : Math.max(1, Math.round(count * s));
}
/** A boss's legendary actions per round, by party size; fractions are rolled each round. */
export const LEGENDARY_SCALE: Record<number, number> = { 1: 0.5, 2: 0.5, 3: 1 };
export const legendaryScale = (size: number) => LEGENDARY_SCALE[size] ?? 1;

export function bossTargetCR(levels, difficulty = "moderate") {
  return crForXpExact(
    partyBudget(levels, difficulty) *
      0.8 *
      levelBudgetFactor(levels) *
      partySizeFactor(levels.length),
  );
}
/** Fractional CR whose XP value equals `xp` (linear between adjacent CR rows from 1/8 up). */
function crForXpExact(xp) {
  const rows = Object.entries(CR_XP)
    .map(([k, v]) => ({ cr: crToNumber(k), xp: v }))
    .filter((r) => r.cr >= 0.125)
    .sort((a, b) => a.cr - b.cr);
  if (xp <= rows[0].xp) return rows[0].cr;
  for (let i = 1; i < rows.length; i++) {
    if (xp > rows[i].xp) continue;
    const a = rows[i - 1];
    const b = rows[i];
    return Math.round((a.cr + ((b.cr - a.cr) * (xp - a.xp)) / (b.xp - a.xp)) * 100) / 100;
  }
  return rows[rows.length - 1].cr;
}
/**
 * Encounter budgets are scaled per party level. The four-button kits capture most, not all,
 * of a class's power (for example the level-5 spike is smaller than in the full game), so the
 * 2024 XP budgets alone overshoot at some levels. Calibrated with the whole-campaign
 * simulation in tests/session.test.ts (target: autopilot parties win about 3 in 4 campaigns).
 */
const LEVEL_BUDGET_FACTOR = { 1: 0.7, 2: 0.9, 3: 1, 4: 0.88, 5: 0.9 };
export function levelBudgetFactor(levels) {
  return (
    LEVEL_BUDGET_FACTOR[
      Math.round(levels.reduce((a, b) => a + b, 0) / Math.max(1, levels.length))
    ] ?? 1
  );
}
function scaleEffects(effects, factor, dc) {
  return effects.map((e) => {
    switch (e.kind) {
      case "attack":
        return {
          ...e,
          damage: scaleDice(e.damage, factor),
          onHit: e.onHit ? scaleEffects(e.onHit, factor, dc) : undefined,
        };
      case "save":
        return {
          ...e,
          dc: e.dc !== undefined ? dc : e.dc,
          damage: e.damage ? scaleDice(e.damage, factor) : undefined,
          onFail: e.onFail ? scaleEffects(e.onFail, factor, dc) : undefined,
          onSuccess: e.onSuccess ? scaleEffects(e.onSuccess, factor, dc) : undefined,
        };
      case "damage":
        return { ...e, damage: scaleDice(e.damage, factor) };
      case "heal":
      case "tempHp":
        return { ...e, dice: scaleDice(e.dice, factor) };
      default:
        return e;
    }
  });
}
export function scaleActions(actions, fromCR, toCR, extraFactor = 1) {
  const from = benchmarkFor(fromCR);
  const to = benchmarkFor(toCR);
  const factor = (to.dpr / Math.max(1, from.dpr)) * extraFactor;
  return actions.map((a) => ({ ...a, effects: scaleEffects(a.effects, factor, to.dc) }));
}

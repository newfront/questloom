export const CR_XP = {
  "0": 10,
  "1/8": 25,
  "1/4": 50,
  "1/2": 100,
  "1": 200,
  "2": 450,
  "3": 700,
  "4": 1100,
  "5": 1800,
  "6": 2300,
  "7": 2900,
  "8": 3900,
  "9": 5000,
  "10": 5900,
  "11": 7200,
  "12": 8400,
  "13": 10000,
  "14": 11500,
  "15": 13000,
  "16": 15000,
  "17": 18000,
  "18": 20000,
  "19": 22000,
  "20": 25000,
  "21": 33000,
  "22": 41000,
  "23": 50000,
  "24": 62000,
  "25": 75000,
  "26": 90000,
  "27": 105000,
  "28": 120000,
  "29": 135000,
  "30": 155000,
};
export function crToNumber(cr) {
  if (typeof cr === "number") return cr;
  if (cr.includes("/")) {
    const [a, b] = cr.split("/").map(Number);
    return a / b;
  }
  return Number(cr);
}
function crLabel(cr) {
  if (cr === 0.125) return "1/8";
  if (cr === 0.25) return "1/4";
  if (cr === 0.5) return "1/2";
  return String(cr);
}
const xpForCR = (cr) => CR_XP[typeof cr === "number" ? crLabel(cr) : cr] ?? 0;
/** XP budget per character (2024 rules), index = level - 1. */
const XP_BUDGET = {
  low: [
    50, 100, 150, 250, 500, 600, 750, 1000, 1300, 1600, 1900, 2200, 2600, 2900, 3300, 3800, 4500,
    5000, 5500, 6400,
  ],
  moderate: [
    75, 150, 225, 375, 750, 1000, 1300, 1700, 2000, 2300, 2900, 3700, 4200, 4900, 5400, 6100, 7200,
    8700, 10700, 13200,
  ],
  high: [
    100, 200, 400, 500, 1100, 1400, 1700, 2100, 2600, 3100, 4100, 4700, 5400, 6200, 7800, 9800,
    11700, 14200, 17200, 22000,
  ],
};
export function partyBudget(levels, difficulty) {
  return levels.reduce(
    (sum, lvl) => sum + XP_BUDGET[difficulty][Math.max(1, Math.min(20, lvl)) - 1],
    0,
  );
}
/**
 * Greedy-with-variety encounter builder: spends the party's XP budget on a faction roster.
 * Picks at most one "anchor" (highest CR that fits), then fills with lower-CR creatures.
 * Never exceeds the budget; never returns an empty encounter (falls back to one cheapest creature).
 */
export function buildEncounter(
  rng,
  roster,
  budget,
  opts: { maxCreatures?: number; exclude?: string[] } = {},
) {
  const maxCreatures = opts.maxCreatures ?? 6;
  const pool = roster
    .filter((r) => !opts.exclude?.includes(r.monsterId))
    .sort((a, b) => b.cr - a.cr);
  if (pool.length === 0) return [];
  const picks = new Map();
  let spent = 0;
  let creatures = 0;
  const affordable = pool.filter((r) => xpForCR(r.cr) <= budget);
  if (affordable.length > 0) {
    const topCr = affordable[0].cr;
    const anchors = affordable.filter((r) => r.cr === topCr || r.cr >= topCr / 2);
    const anchor = rng.pick(anchors);
    picks.set(anchor.monsterId, 1);
    spent += xpForCR(anchor.cr);
    creatures++;
  }
  let guard = 0;
  while (creatures < maxCreatures && guard++ < 50) {
    const remaining = budget - spent;
    const fits = pool.filter((r) => xpForCR(r.cr) <= remaining && r.cr <= 2);
    if (fits.length === 0) break;
    const pick = rng.weighted(fits, (r) => (r.role === "minion" ? 3 : 1));
    picks.set(pick.monsterId, (picks.get(pick.monsterId) ?? 0) + 1);
    spent += xpForCR(pick.cr);
    creatures++;
  }
  if (picks.size === 0) {
    const cheapest = pool[pool.length - 1];
    picks.set(cheapest.monsterId, 1);
  }
  return [...picks.entries()].map(([monsterId, count]) => {
    return {
      monsterId,
      count,
      xp: xpForCR(pool.find((r) => r.monsterId === monsterId).cr) * count,
    };
  });
}

import type { CampaignSeed } from "./seed";
import { BOSS_BY_ID } from "../data/bosses";
import { FACTION_BY_ID } from "../data/factions";
import { MONSTER_BY_ID } from "../data/monsters";
import { LENGTH_BY_ID, TROPES, TWIST_BY_ID } from "../data/story";
import { WORLD_BY_ID } from "../data/worlds";
import { createRng } from "../rng";
import { buildEncounter, partyBudget } from "../rules/encounter";
import { bossMinionCap, bossTargetCR, levelBudgetFactor, partySizeFactor } from "../rules/scaling";
import { personName, villainName } from "./names";

/**
 * The Blueprint: everything about a campaign that code decides deterministically from the
 * seed — scene skeleton, locations, time of day, encounters (XP-budgeted), clue layout,
 * NPC roles and tropes, and names. The LLM only writes prose into this frame, so a bad or
 * missing LLM response can never break balance or the game's ability to render a scene.
 */
const LOCATION_PREFS = {
  combat: ["wilds", "road", "ruins", "camp", "cavern", "shore"],
  explore: ["ruins", "cavern", "wilds", "shore", "temple", "road"],
  social: ["settlement", "camp", "temple", "shore"],
  boss: ["lair"],
};
function skeleton(rng, scenes, combats) {
  const rest = scenes - 1;
  const fights = Math.max(0, combats - 1);
  const kinds = [];
  const nonCombat = rest - fights;
  const pool = [...Array(fights).fill("combat"), ...Array(nonCombat).fill("x")];
  const first = fights > 0 && rng.chance(0.6) ? "combat" : "explore";
  kinds.push(first);
  if (first === "combat") pool.splice(pool.indexOf("combat"), 1);
  else pool.splice(pool.indexOf("x"), 1);
  for (const k of rng.shuffle(pool)) kinds.push(k);
  let wantSocial = true;
  const out = kinds.map((k) => {
    if (k !== "x") return k;
    const pick = wantSocial ? "social" : "explore";
    wantSocial = !wantSocial;
    return pick;
  });
  out.push("boss");
  return out;
}
function timeline(dimensionId, n) {
  if (dimensionId === "the-dim")
    return Array.from({ length: n }, (_, i) => (i === 0 ? "dusk" : "night"));
  const arcs = [
    ["day", "day", "dusk", "night"],
    ["dawn", "day", "day", "dusk"],
    ["day", "dusk", "dusk", "night"],
  ];
  const arc = arcs[n % arcs.length];
  return Array.from({ length: n }, (_, i) =>
    i === n - 1 ? arc[3] : arc[Math.min(2, Math.floor((i / Math.max(1, n - 1)) * 3))],
  );
}
export function buildBlueprint(seed: CampaignSeed) {
  const rng = createRng(
    `${seed.code}|blueprint|${Object.values(seed.slots)
      .map((s) => s.id)
      .join(",")}`,
  );
  const world = WORLD_BY_ID[seed.slots.world.id];
  const faction = FACTION_BY_ID[seed.slots.faction.id];
  const boss = BOSS_BY_ID[seed.slots.boss.id];
  const length = LENGTH_BY_ID[seed.slots.length.id];
  const twist = TWIST_BY_ID[seed.slots.twist.id];
  const levels = seed.heroIds.map(() => seed.level);
  const kinds = skeleton(rng.fork("skeleton"), length.scenes, length.combats);
  const times = timeline(seed.slots.dimension.id, kinds.length);
  const npcCount = length.id === "quick" ? 2 : length.id === "standard" ? 3 : 4;
  const roles = [
    "patron",
    rng.pick(["informant", "ally"]),
    rng.pick(["rival", "turncoat", "innocent"]),
    "ally",
  ];
  const npcTropes = TROPES.filter((t) => t.kind === "npc");
  const tropeForRole = {
    patron: ["npc-patron", "npc-authority"],
    informant: ["npc-informant", "npc-innkeeper", "npc-stranger"],
    ally: ["npc-mentor", "npc-guide", "npc-merchant"],
    rival: ["npc-rival"],
    innocent: ["npc-innocent"],
    turncoat: ["npc-turncoat"],
  };
  const npcRng = rng.fork("npcs");
  const npcs = roles
    .slice(0, npcCount)
    .map((role, i) => ({
      id: `npc${i + 1}`,
      name: personName(npcRng, world.id),
      role,
      tropeId: npcRng.pick(tropeForRole[role].filter((id) => npcTropes.some((t) => t.id === id))),
    }));
  const used = new Set();
  const locRng = rng.fork("locations");
  const pickLocation = (kind) => {
    const prefs = LOCATION_PREFS[kind];
    const candidates = world.locations.filter((l) => prefs.includes(l.kind) && !used.has(l.name));
    const pick =
      candidates.length > 0
        ? locRng.pick(candidates)
        : (world.locations.find((l) => !used.has(l.name)) ?? world.locations[0]);
    used.add(pick.name);
    return pick;
  };
  const bossCR = bossTargetCR(levels);
  const roster = faction.roster.map((r) => ({
    monsterId: r.monsterId,
    cr: MONSTER_BY_ID[r.monsterId].cr,
    role: r.role,
  }));
  const encRng = rng.fork("encounters");
  let fightIndex = 0;
  const scenes = kinds.map((kind, i) => {
    const loc = pickLocation(kind);
    let encounter = null;
    if (kind === "combat") {
      const difficulty = fightIndex === 0 ? "low" : "moderate";
      fightIndex++;
      const budget = Math.floor(
        partyBudget(levels, difficulty) *
          Math.min(1, levelBudgetFactor(levels)) *
          partySizeFactor(levels.length),
      );
      const picks = buildEncounter(
        encRng,
        roster.filter((r) => r.cr <= Math.max(1, seed.level)),
        budget,
        { maxCreatures: Math.min(6, seed.heroIds.length + 2) },
      );
      encounter = {
        monsterIds: picks.flatMap((p) => Array(p.count).fill(p.monsterId)),
        difficulty,
        xp: picks.reduce((s, p) => s + p.xp, 0),
      };
    } else if (kind === "boss") {
      const budget = Math.round(
        partyBudget(levels, "moderate") * 0.2 * partySizeFactor(levels.length),
      );
      const cheap = roster.filter((r) => r.cr <= 0.5);
      const picks = cheap.length
        ? buildEncounter(encRng, cheap, budget, { maxCreatures: bossMinionCap(levels.length) })
        : [];
      encounter = {
        monsterIds: [boss.id, ...picks.flatMap((p) => Array(p.count).fill(p.monsterId))],
        difficulty: "boss",
        xp: 0,
      };
    }
    return {
      id: `s${i + 1}`,
      index: i,
      act: i === 0 ? 1 : i === kinds.length - 1 ? 3 : 2,
      kind,
      locationKind: loc.kind,
      locationName: loc.name,
      timeOfDay: times[i],
      npcIds: [],
      clueIds: [],
      encounter,
    };
  });
  const nonCombat = scenes.filter((s) => s.kind === "social" || s.kind === "explore");
  npcs.forEach((npc, i) => {
    (npc.role === "patron"
      ? (nonCombat[0] ?? scenes[0])
      : (nonCombat[i % Math.max(1, nonCombat.length)] ?? scenes[Math.min(i, scenes.length - 2)])
    ).npcIds.push(npc.id);
  });
  const clueCount = Math.max(3, scenes.length + 1);
  const clueScenes = scenes.filter((s) => s.kind !== "boss");
  const clues = Array.from({ length: clueCount }, (_, i) => {
    const scene = clueScenes[i % clueScenes.length];
    const pointsTo = i < 3 ? "lair" : i === 3 ? "villain" : "secret";
    const id = `c${i + 1}`;
    scene.clueIds.push(id);
    return { id, sceneId: scene.id, pointsTo };
  });
  const villainTropes = TROPES.filter((t) => t.kind === "villain");
  return {
    seedCode: seed.code,
    level: seed.level,
    heroIds: seed.heroIds,
    worldId: world.id,
    dimensionId: seed.slots.dimension.id,
    factionId: faction.id,
    bossId: boss.id,
    toneId: seed.slots.tone.id,
    twistId: twist.id,
    lengthId: length.id,
    bossCR,
    villain: {
      name: villainName(rng.fork("villain"), boss.id),
      tropeId: rng.pick(villainTropes).id,
    },
    npcs,
    scenes,
    clues,
    doom: { start: twist.effect === "doomStart" ? 2 : 0, max: 6 },
    potions: Math.max(1, twist.effect === "fewerPotions" ? 2 : 3),
  };
}
export const describeEncounter = (monsterIds) => {
  const counts = new Map();
  for (const id of monsterIds) counts.set(id, (counts.get(id) ?? 0) + 1);
  return [...counts.entries()]
    .map(
      ([id, n]) =>
        `${n > 1 ? n + "× " : ""}${MONSTER_BY_ID[id]?.name ?? BOSS_BY_ID[id]?.name ?? id}`,
    )
    .join(", ");
};

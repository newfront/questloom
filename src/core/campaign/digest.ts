import { BOSS_BY_ID } from "../data/bosses";
import { CLASS_BY_ID, SPECIES_BY_ID } from "../data/classes";
import { DIMENSION_BY_ID } from "../data/dimensions";
import { FACTION_BY_ID } from "../data/factions";
import { HERO_BY_ID } from "../data/heroes";
import { MONSTER_BY_ID } from "../data/monsters";
import {
  LENGTH_BY_ID,
  OVERUSED_NAMES,
  OVERUSED_OCCUPATIONS,
  TONE_BY_ID,
  TROPE_BY_ID,
  TWIST_BY_ID,
} from "../data/story";
import { WORLD_BY_ID } from "../data/worlds";
import { SKILL_NAMES } from "../rules/types";
import { describeEncounter } from "./blueprint";
import { DCS, LIMITS } from "./schema";

/**
 * The Digest: the compact, self-contained brief the storyteller LLM receives.
 * It carries the Blueprint (structure the model must keep) plus just enough catalog
 * flavor to write good prose. Nothing here is free-form player input.
 */
export function buildDigest(bp) {
  const world = WORLD_BY_ID[bp.worldId];
  const dim = DIMENSION_BY_ID[bp.dimensionId];
  const faction = FACTION_BY_ID[bp.factionId];
  const boss = BOSS_BY_ID[bp.bossId];
  const tone = TONE_BY_ID[bp.toneId];
  const twist = TWIST_BY_ID[bp.twistId];
  const length = LENGTH_BY_ID[bp.lengthId];
  return {
    seedCode: bp.seedCode,
    session: { length: length.name, minutes: length.minutes, partyLevel: bp.level },
    tone: { name: tone.name, narration: tone.narration, avoid: tone.avoid },
    world: {
      name: world.name,
      genre: world.genre,
      summary: world.summary,
      hazards: world.hazards,
      inhabitants: world.inhabitants,
      conflictSeeds: world.conflictSeeds,
    },
    dimension: {
      name: dim.name,
      summary: dim.summary,
      rules: dim.rules.map((r) => `${r.name}: ${r.text}`),
    },
    faction: {
      name: faction.name,
      summary: faction.summary,
      tactics: faction.tactics,
      motives: faction.motives,
      omens: faction.omens,
      loot: faction.loot,
      creatures: faction.roster.map((r) => ({
        name: MONSTER_BY_ID[r.monsterId].name,
        role: r.role,
        blurb: MONSTER_BY_ID[r.monsterId].blurb,
      })),
    },
    villain: {
      name: bp.villain.name,
      creature: boss.name,
      blurb: boss.blurb,
      motiveOptions: boss.motives,
      lairFeatures: boss.lairFeatures,
      trope: TROPE_BY_ID[bp.villain.tropeId]
        ? {
            name: TROPE_BY_ID[bp.villain.tropeId].name,
            description: TROPE_BY_ID[bp.villain.tropeId].description,
          }
        : null,
      fightPhases: boss.phases.map((p) => p.name),
    },
    twist: { name: twist.name, text: twist.text },
    party: bp.heroIds.map((id) => {
      const h = HERO_BY_ID[id];
      return {
        name: h.name,
        epithet: h.epithet,
        pronouns: h.pronouns,
        class: CLASS_BY_ID[h.classId].name,
        species: SPECIES_BY_ID[h.speciesId].name,
        want: h.want,
        flaw: h.flaw,
        skills: h.skills,
      };
    }),
    npcs: bp.npcs.map((n) => ({
      id: n.id,
      name: n.name,
      role: n.role,
      trope: TROPE_BY_ID[n.tropeId]?.name,
      tropeNote: TROPE_BY_ID[n.tropeId]?.description,
    })),
    scenes: bp.scenes.map((s) => ({
      id: s.id,
      act: s.act,
      kind: s.kind,
      location: s.locationName,
      locationKind: s.locationKind,
      timeOfDay: s.timeOfDay,
      npcIds: s.npcIds,
      clueIds: s.clueIds,
      enemies: s.encounter ? describeEncounter(s.encounter.monsterIds) : null,
      approachesNeeded: s.kind === "social" || s.kind === "explore" ? 3 : 0,
    })),
    clues: bp.clues.map((c) => ({ id: c.id, revealedIn: c.sceneId, pointsTo: c.pointsTo })),
    rules: {
      skills: SKILL_NAMES,
      dcs: [...DCS],
      dcGuide: "10 easy, 12-13 moderate, 15 hard, 18 very hard, 20 heroic",
      bannedNames: OVERUSED_NAMES,
      bannedOccupations: OVERUSED_OCCUPATIONS,
      contentRating:
        "PG-13: stylized fantasy combat is fine; no gore, sexual content, slurs, or real-world hate.",
      limits: LIMITS,
    },
  };
}

import { describe, expect, it } from "vitest";
import { buildBlueprint } from "../src/core/campaign/blueprint";
import { offlineStoryline } from "../src/core/campaign/offline";
import { createSeed } from "../src/core/campaign/seed";
import { hasMajorIssues, normalizeStoryline } from "../src/core/campaign/validate";
import { DIMENSIONS } from "../src/core/data/dimensions";
import { FACTIONS } from "../src/core/data/factions";
import { HEROES } from "../src/core/data/heroes";
import { LENGTHS } from "../src/core/data/story";
import { WORLDS } from "../src/core/data/worlds";
import { playThrough } from "./helpers/autoplay";

const HERO_IDS = HEROES.map((h) => h.id);
/** A party of `size` distinct heroes, varied by `i`. */
const party = (size: number, i: number) =>
  Array.from({ length: size }, (_, k) => HERO_IDS[(i * 3 + k * 7) % HERO_IDS.length]).filter(
    (id, j, all) => all.indexOf(id) === j,
  );

describe("a whole campaign, offline", () => {
  it("plays from the designer to the epilogue", async () => {
    const { session, outcome, fights } = await playThrough("EMBER-OWL-4127");
    expect(session.phase).toBe("epilogue");
    expect(["victory", "defeat"]).toContain(outcome);
    expect(fights).toBeGreaterThanOrEqual(1);
    expect(session.story.title.length).toBeGreaterThan(0);
    expect(session.story.scenes.map((s) => s.id)).toEqual(session.bp.scenes.map((s) => s.id));
  });

  it("replays identically for the same seed", async () => {
    const a = await playThrough("GLOOM-RAVEN-8356", { rngSeed: "fixed" });
    const b = await playThrough("GLOOM-RAVEN-8356", { rngSeed: "fixed" });
    expect(b.outcome).toBe(a.outcome);
    expect(b.session.log).toEqual(a.session.log);
    expect(b.session.doom).toBe(a.session.doom);
  });

  it("never gets stuck for any world, dimension and enemy faction", async () => {
    let played = 0;
    for (const world of WORLDS)
      for (const dimension of DIMENSIONS)
        for (const faction of FACTIONS) {
          const r = await playThrough(`SWEEP-${played}`, {
            slots: { world: world.id, dimension: dimension.id, faction: faction.id },
          });
          expect(r.session.phase).toBe("epilogue");
          played++;
        }
    expect(played).toBe(WORLDS.length * DIMENSIONS.length * FACTIONS.length);
  });

  it("never gets stuck for any party size, level and campaign length", async () => {
    for (const size of [2, 3, 4, 5])
      for (const level of [1, 2, 3, 4, 5])
        for (const length of LENGTHS) {
          const r = await playThrough(`SIZE-${size}-${level}-${length.id}`, {
            heroIds: party(size, level),
            level,
            slots: { length: length.id },
          });
          expect(r.session.phase).toBe("epilogue");
        }
  });

  it("the offline storyteller always satisfies the storyline validator", () => {
    for (let i = 0; i < 60; i++) {
      const bp = buildBlueprint(createSeed(`VALID-${i}`));
      const story = offlineStoryline(bp);
      const { issues } = normalizeStoryline(story, bp, story);
      expect(hasMajorIssues(issues)).toBe(false);
    }
  });
});

describe("balance (autopilot heroes, first approach every scene)", () => {
  /** Campaign win rate at each level 1–5, and the share of all fights won. */
  async function winRates(size: number) {
    const runs = 40;
    const perLevel: number[] = [];
    let fights = 0;
    let fightsWon = 0;
    for (const level of [1, 2, 3, 4, 5]) {
      let won = 0;
      for (let i = 0; i < runs; i++) {
        const r = await playThrough(`BALANCE-${size}-${level}-${i}`, {
          heroIds: party(size, i),
          level,
        });
        if (r.outcome === "victory") won++;
        fights += r.fights;
        fightsWon += r.fightsWon;
      }
      perLevel.push(won / runs);
    }
    const mean = perLevel.reduce((a, b) => a + b) / perLevel.length;
    return { perLevel, mean, fights: fightsWon / fights };
  }

  // Calibration target (rules/scaling.ts): autopilot parties win about 3 in 4 campaigns, whatever
  // the party size. Small parties get smaller budgets, fewer boss minions and summons, and (two
  // heroes) half the legendary actions.
  it.each([2, 3, 4])("a %i-hero party wins about 3 in 4 campaigns at every level", async (size) => {
    const r = await winRates(size);
    expect(Math.min(...r.perLevel)).toBeGreaterThanOrEqual(0.5);
    expect(r.mean).toBeGreaterThanOrEqual(0.6);
    expect(r.mean).toBeLessThanOrEqual(0.92);
    expect(r.fights).toBeGreaterThanOrEqual(0.75);
  });

  it("a five-hero party wins most campaigns (not tuned: it is the easy end)", async () => {
    const r = await winRates(5);
    expect(Math.min(...r.perLevel)).toBeGreaterThanOrEqual(0.6);
  });
});

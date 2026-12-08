import { createSeed } from "../../src/core/campaign/seed";
import type { Phase } from "../../src/net/protocol";
import { HostSession } from "../../src/session/host-session";

export interface PlayResult {
  session: HostSession;
  outcome: string;
  fights: number;
  fightsWon: number;
  steps: number;
}

/**
 * Plays one whole campaign headlessly: offline storyteller, the leading approach in every scene,
 * and autopilot for every hero in every fight. Deterministic for a given seed code and rng seed.
 */
export async function playThrough(
  seedCode: string,
  opts: {
    heroIds?: string[];
    level?: number;
    rngSeed?: string;
    /** Designer choices to apply before weaving, e.g. { world: "underreach" }. */
    slots?: Record<string, string>;
  } = {},
): Promise<PlayResult> {
  const session = new HostSession({
    seed: createSeed(seedCode, { heroIds: opts.heroIds, level: opts.level }),
    tableCode: "TEST",
    rngSeed: opts.rngSeed ?? `${seedCode}|autoplay`,
  });
  for (const [slot, id] of Object.entries(opts.slots ?? {})) session.choose(slot, id);
  // Read the phase through a function: TypeScript would otherwise keep it narrowed across calls.
  const phase = (): Phase => session.phase;
  await session.weaveCampaign(null, "");
  if (phase() !== "briefing") throw new Error(`weaving ended in ${session.phase}`);
  session.begin();
  let fights = 0;
  let fightsWon = 0;
  let steps = 0;
  while (phase() !== "epilogue") {
    if (++steps > 10_000) throw new Error(`stuck in ${session.phase}/${session.sceneStage}`);
    if (phase() === "scene" && session.sceneStage === "open") {
      if (session.isFightScene()) session.startCombat();
      else session.resolve();
    } else if (phase() === "scene" && session.sceneStage === "result") {
      session.next();
    } else if (phase() === "combat") {
      const engine = session.engine;
      if (session.combatOver()) {
        fights++;
        if (engine.outcome === "victory") fightsWon++;
        session.endCombat();
      } else if (engine.phase === "heroes" && engine.needsPlans()) {
        session.autoPlan(session.waitingHeroes());
      } else {
        session.combatStep();
      }
    } else {
      throw new Error(`unexpected phase ${session.phase}`);
    }
  }
  return { session, outcome: session.outcome, fights, fightsWon, steps };
}

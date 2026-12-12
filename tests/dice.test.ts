import { describe, expect, it } from "vitest";
import { createSeed } from "../src/core/campaign/seed";
import type { HostView, PlayerPresence } from "../src/net/protocol";
import type { Room } from "../src/net/room";
import { HostSession } from "../src/session/host-session";
import { TableHost } from "../src/session/table";
import { memoryHub, settle } from "./helpers/memory-room";

/** Real dice: d20s rolled at the table and tapped in on a phone or the host screen. */
function table(seed = "DICE-TEST-1", hooks: ConstructorParameters<typeof TableHost>[2] = {}) {
  const hub = memoryHub();
  const session = new HostSession({ seed: createSeed(seed), tableCode: "QXZK", rngSeed: "dice" });
  const host = new TableHost(session, hub.join("host"), hooks);
  return { hub, session, host };
}
const hostView = (room: Room): HostView | undefined =>
  room.peers().find((p) => p.presence.h)?.presence.h;
const publish = (room: Room, p: PlayerPresence) => room.setPresence({ p });

/** Into the first scene with a check to roll (fights have none). */
async function toCheck(session: HostSession) {
  await session.weaveCampaign(null, "");
  session.begin();
  while (session.isFightScene()) {
    session.startCombat();
    while (!session.combatOver()) {
      if (session.engine.phase === "heroes" && session.engine.needsPlans()) session.autoPlan();
      else session.combatStep();
    }
    session.endCombat();
    session.next();
  }
}
/** Into a fight, at the heroes' first planning phase. */
async function toFight(session: HostSession) {
  await session.weaveCampaign(null, "");
  session.begin();
  while (!session.isFightScene()) {
    session.resolve();
    session.next();
  }
  session.startCombat();
  for (
    let i = 0;
    i < 50 && !(session.engine.phase === "heroes" && session.engine.needsPlans());
    i++
  )
    session.combatStep();
}

describe("real dice", () => {
  it("a check waits for the d20 rolled at the table, then uses it", async () => {
    const { session } = table();
    await toCheck(session);
    const ask = session.askRoll();
    expect(ask).toMatchObject({ heroId: expect.any(String), skill: expect.any(String) });
    // Votes are closed while the hero rolls.
    const other = session.options().find((o) => o.id !== ask.optionId);
    if (other) session.vote("host", other.id);
    expect(session.votes.size).toBe(0);
    const c = session.resolve(undefined, 17);
    expect(c).toMatchObject({ optionId: ask.optionId, natural: 17, rolls: [17], hand: true });
    expect(c.total).toBe(17 + c.modifier);
    expect(session.pendingRoll).toBeUndefined();
  });

  it("a d20 out of range, or none, is rolled by the game", async () => {
    const { session } = table();
    await toCheck(session);
    session.askRoll();
    const c = session.resolve(undefined, 25);
    expect(c.hand).toBeUndefined();
    expect(c.natural).toBeGreaterThanOrEqual(1);
    expect(c.natural).toBeLessThanOrEqual(20);
  });

  it("the hero's player rolls on their phone; nobody else can answer", async () => {
    const rolled = [];
    const { hub, session, host } = table("DICE-TEST-1", {
      onRoll: (peer, n) => {
        rolled.push([peer, n]);
        session.resolve(undefined, n || undefined);
      },
    });
    await toCheck(session);
    const heroId = session.preview(session.chosenOption()).hero.id;
    const phone = hub.join("phone-ada");
    const other = hub.join("phone-bo");
    publish(phone, { table: "QXZK", name: "Ada", hero: heroId, dice: 1 });
    publish(other, { table: "QXZK", name: "Bo" });
    await settle();
    expect(host.rollsByHand(heroId)).toBe(true);
    session.askRoll();
    await settle();
    const view = hostView(phone);
    expect(view.ask).toMatchObject({ hero: heroId, dc: expect.any(Number) });
    expect(view.vote).toBeUndefined();
    publish(other, { table: "QXZK", name: "Bo", roll: [1, 20] });
    await settle();
    expect(rolled).toEqual([]);
    publish(phone, { table: "QXZK", name: "Ada", hero: heroId, dice: 1, roll: [1, 3] });
    await settle();
    expect(rolled).toEqual([["phone-ada", 3]]);
    expect(session.lastCheck).toMatchObject({ natural: 3, hand: true });
  });

  it("a phone can hand the check back to the game (0)", async () => {
    const { hub, session } = table();
    await toCheck(session);
    const heroId = session.preview(session.chosenOption()).hero.id;
    const phone = hub.join("phone-cy");
    publish(phone, { table: "QXZK", name: "Cy", hero: heroId, dice: 1 });
    await settle();
    session.askRoll();
    publish(phone, { table: "QXZK", name: "Cy", hero: heroId, dice: 1, roll: [5, 0] });
    await settle();
    expect(session.lastCheck).toBeDefined();
    expect(session.lastCheck.hand).toBeUndefined();
  });

  it("attack rolls come from the d20s planned with the action, then the game's dice", async () => {
    const { session } = table("DICE-FIGHT-2");
    await toFight(session);
    const e = session.engine;
    const [heroId] = session.waitingHeroes();
    const attack = e
      .choicesFor(`hero-${heroId}`)
      .find((c) => c.usable && c.d20 > 0 && !["all-enemies", "all-allies"].includes(c.target));
    expect(attack, "a usable attack").toBeDefined();
    expect(attack.d20).toBe(e.attackRolls(`hero-${heroId}`, attack.id));
    const naturals = [20, 1, 20, 1].slice(0, attack.d20);
    expect(session.plan(heroId, attack.id, undefined, naturals).ok).toBe(true);
    session.autoPlan();
    const rolls = [];
    for (let i = 0; i < 4 && !rolls.length; i++)
      rolls.push(
        ...session.combatStep().filter((x) => x.t === "roll" && x.actorId === `hero-${heroId}`),
      );
    expect(rolls.length).toBeGreaterThan(0);
    rolls.forEach((r, i) => {
      if (i >= naturals.length) return expect(r.hand).toBeUndefined();
      expect(r.hand).toBe(true);
      // The die rolled at the table comes first; advantage or disadvantage adds the game's die.
      expect(r.rolls[0]).toBe(naturals[i]);
      if (r.mode === "normal") expect(r.natural).toBe(naturals[i]);
    });
  });

  it("phones send attack rolls with their action; bad values are dropped", async () => {
    const { hub, session } = table("DICE-FIGHT-2");
    await toFight(session);
    const [heroId] = session.waitingHeroes();
    const phone = hub.join("phone-di");
    publish(phone, { table: "QXZK", name: "Di", hero: heroId, dice: 1 });
    await settle();
    const acts = hostView(phone).turn.acts[heroId];
    const act = acts.find((a) => a[3] === 1 && (a[5] ?? 0) > 0);
    expect(act, "an attack row with its d20 count").toBeDefined();
    const target = act[4] === "enemy" ? hostView(phone).turn.foes[0][0] : undefined;
    publish(phone, {
      table: "QXZK",
      name: "Di",
      hero: heroId,
      dice: 1,
      act: [1, heroId, act[0], target, [12, 0, 99, 7.5, 19]],
    });
    await settle();
    expect(session.engine.plans.get(`hero-${heroId}`)).toMatchObject({ naturals: [12, 19] });
  });
});

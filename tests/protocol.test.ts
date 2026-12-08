import { describe, expect, it } from "vitest";
import { createSeed } from "../src/core/campaign/seed";
import { cleanText, fitView, type HostView, type PlayerPresence } from "../src/net/protocol";
import type { Room } from "../src/net/room";
import { HostSession } from "../src/session/host-session";
import { TableHost } from "../src/session/table";
import { memoryHub, settle } from "./helpers/memory-room";

function table(seed = "PROTO-TEST-1", hooks: ConstructorParameters<typeof TableHost>[2] = {}) {
  const hub = memoryHub();
  const session = new HostSession({ seed: createSeed(seed), tableCode: "QXZK", rngSeed: "proto" });
  const host = new TableHost(session, hub.join("host"), hooks);
  return { hub, session, host };
}
const hostView = (room: Room): HostView | undefined =>
  room.peers().find((p) => p.presence.h)?.presence.h;
const publish = (room: Room, p: PlayerPresence) => room.setPresence({ p });

describe("host ⇄ phone protocol", () => {
  it("a phone joins, claims a hero and sees the host's view", async () => {
    const { hub, session, host } = table();
    const phone = hub.join("phone-ada");
    const hero = session.seed.heroIds[0];
    publish(phone, { table: "QXZK", name: "Ada", hero, ready: 1 });
    await settle();
    expect(host.players.get("phone-ada")).toMatchObject({ name: "Ada", hero, ready: true });
    expect(host.claims[hero]).toBe("phone-ada");
    const view = hostView(phone);
    expect(view).toMatchObject({ v: 1, code: "QXZK", ph: "lobby" });
    expect(view.heroes.find((row) => row[0] === hero)[4]).toBe("phone-ada");
  });

  it("ignores phones at another table and releases claims when a phone leaves", async () => {
    const { hub, session, host } = table();
    const hero = session.seed.heroIds[1];
    const stranger = hub.join("phone-other");
    publish(stranger, { table: "ZZZZ", name: "Mallory", hero });
    const phone = hub.join("phone-bo");
    publish(phone, { table: "QXZK", name: "Bo", hero });
    await settle();
    expect(host.players.has("phone-other")).toBe(false);
    expect(host.claims[hero]).toBe("phone-bo");
    phone.leave();
    await settle();
    expect(host.claims[hero]).toBeUndefined();
    expect(host.players.size).toBe(0);
  });

  it("phone votes are tallied for the open scene", async () => {
    const { hub, session } = table();
    await session.weaveCampaign(null, "");
    session.begin();
    // Walk forward to the first scene with approaches (fights have none).
    while (session.isFightScene()) {
      session.startCombat();
      while (!session.combatOver()) {
        if (session.engine.phase === "heroes" && session.engine.needsPlans()) session.autoPlan();
        else session.combatStep();
      }
      session.endCombat();
      session.next();
    }
    const phone = hub.join("phone-cy");
    await settle();
    const vote = hostView(phone).vote;
    expect(vote.o.length).toBeGreaterThan(0);
    publish(phone, { table: "QXZK", name: "Cy", vote: [vote.id, vote.o[0][0]] });
    await settle();
    expect(session.tally()[vote.o[0][0]]).toBe(1);
    expect(hostView(phone).vote.n[vote.o[0][0]]).toBe(1);
  });

  it("phones see a skill check's result only once the host screen's die has landed", async () => {
    let rolling = false;
    const { hub, session, host } = table("PROTO-TEST-1", { rolling: () => rolling });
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
    const phone = hub.join("phone-ed");
    rolling = true; // the host sets this as it starts the d20 animation
    const check = session.resolve();
    await settle();
    expect(hostView(phone).check).toBeUndefined();
    expect(hostView(phone).msg).toBe("🎲 Rolling…");
    rolling = false; // the die landed
    host.schedule();
    await settle();
    expect(hostView(phone).check).toMatchObject({ nat: check.natural, total: check.total });
  });

  it("combat plans apply to the phone's own hero only, once per sequence number", async () => {
    const { hub, session } = table("PROTO-FIGHT-2");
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
    // Claim a hero who is still up: enemies that win initiative can down someone before round 1.
    const [mine, other] = session.waitingHeroes();
    const phone = hub.join("phone-di");
    publish(phone, { table: "QXZK", name: "Di", hero: mine });
    await settle();
    const turn = hostView(phone).turn;
    expect(turn.wait).toEqual(expect.arrayContaining([mine, other]));
    const act = turn.acts[mine].find((a) => a[3] === 1 && a[4] === "self") ?? turn.acts[mine][0];
    const target = act[4] === "enemy" ? turn.foes[0][0] : undefined;
    // Acting for someone else's hero is ignored.
    publish(phone, { table: "QXZK", name: "Di", hero: mine, act: [1, other, act[0], target] });
    await settle();
    expect(session.waitingHeroes()).toContain(other);
    publish(phone, { table: "QXZK", name: "Di", hero: mine, act: [2, mine, act[0], target] });
    await settle();
    expect(session.waitingHeroes()).not.toContain(mine);
    // Re-sending the same sequence number after an unplan does not re-apply it.
    session.unplan(mine);
    phone.setPresence({
      p: { table: "QXZK", name: "Di", hero: mine, act: [2, mine, act[0], target] },
    });
    await settle();
    expect(session.waitingHeroes()).toContain(mine);
  });
});

describe("presence payloads", () => {
  it("fitView keeps a crowded combat view inside the presence budget", () => {
    const long = "An extraordinarily long and florid description ".repeat(6);
    const view: HostView = {
      v: 1,
      code: "QXZK",
      ph: "combat",
      title: long.slice(0, 70),
      heroes: Array.from({ length: 5 }, (_, i) => [
        `hero-${i}`,
        `Hero${i}`,
        30,
        44,
        `peer-${i}`,
        "w",
      ]),
      msg: long,
      roster: ["a", "b", "c"],
      turn: {
        r: 3,
        wait: ["h0", "h1", "h2", "h3", "h4"],
        acts: Object.fromEntries(
          Array.from({ length: 5 }, (_, h) => [
            `h${h}`,
            Array.from({ length: 9 }, (_, a) => [
              `action_${a}`,
              "⚔",
              `Very Long Action Name ${a}`,
              1,
              "enemy",
            ]),
          ]),
        ),
        foes: Array.from({ length: 8 }, (_, i) => [`f0m${i}`, `Goblin Skirmisher ${i}`, 7]),
        allies: Array.from({ length: 5 }, (_, i) => [`hero-${i}`, `Hero${i}`, 30]),
        intents: Array.from({ length: 8 }, () => long.slice(0, 64)),
      },
    };
    const fitted = fitView(view);
    expect(new TextEncoder().encode(JSON.stringify({ h: fitted })).length).toBeLessThanOrEqual(
      3900,
    );
    expect(fitted.turn.wait).toEqual(view.turn.wait);
  });

  it("cleanText strips control and bidi-override characters and clamps length", () => {
    expect(cleanText("Ad\u0000a‮ evil​", 40)).toBe("Ada evil");
    expect(cleanText("x".repeat(50), 24)).toHaveLength(24);
    expect(cleanText(42, 10)).toBe("");
  });
});

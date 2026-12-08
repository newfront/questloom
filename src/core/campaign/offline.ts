import { BOSS_BY_ID } from "../data/bosses";
import { DIMENSION_BY_ID } from "../data/dimensions";
import { FACTION_BY_ID } from "../data/factions";
import { HERO_BY_ID } from "../data/heroes";
import { TONE_BY_ID, TROPE_BY_ID, TWIST_BY_ID } from "../data/story";
import { WORLD_BY_ID } from "../data/worlds";
import { createRng } from "../rng";
import { describeEncounter } from "./blueprint";

/**
 * Offline storyteller: a seeded, Tracery-style grammar that fills a Blueprint with
 * serviceable prose. It is the guaranteed fallback (no network, no key, no consent) and
 * the patch source when an LLM reply is missing pieces. Same blueprint → same story.
 */
function expand(rng, g, symbol, depth = 0) {
  const options = g[symbol];
  if (!options || options.length === 0) return symbol;
  const text = rng.pick(options);
  if (depth > 8) return text;
  return text.replace(/#([a-zA-Z0-9_]+)#/g, (_, s) => expand(rng, g, s, depth + 1));
}
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const lower = (s) => s.charAt(0).toLowerCase() + s.slice(1);
const APPROACHES = {
  social: [
    {
      skill: "Persuasion",
      label: "Appeal to their better nature",
      success: "They lower their guard and tell you what they know.",
      failure: "They clam up, and word of your questions travels fast.",
    },
    {
      skill: "Insight",
      label: "Read what they are not saying",
      success: "You catch the lie, and the truth underneath it.",
      failure: "You trust the wrong detail and lose precious time.",
    },
    {
      skill: "Intimidation",
      label: "Lean on them",
      success: "Fear loosens their tongue.",
      failure: "They bolt, and someone else hears about it.",
    },
    {
      skill: "Deception",
      label: "Pretend you already know",
      success: "They fill in the gaps without realizing it.",
      failure: "They see through the bluff and play you instead.",
    },
    {
      skill: "Performance",
      label: "Win the room",
      success: "The crowd warms to you and offers help freely.",
      failure: "The room turns cold; you will get nothing here tonight.",
    },
  ],
  explore: [
    {
      skill: "Investigation",
      label: "Search for what others missed",
      success: "You find the detail that changes everything.",
      failure: "The search takes too long and something stirs.",
    },
    {
      skill: "Perception",
      label: "Watch and listen",
      success: "You spot the danger before it springs.",
      failure: "You notice it a heartbeat too late.",
    },
    {
      skill: "Survival",
      label: "Follow the trail",
      success: "The tracks lead you straight to the truth.",
      failure: "You lose the trail and must double back.",
    },
    {
      skill: "Athletics",
      label: "Force a way through",
      success: "Brute effort opens the path.",
      failure: "You make it through, battered and loud.",
    },
    {
      skill: "Stealth",
      label: "Slip past unseen",
      success: "No one ever knew you were here.",
      failure: "A shout goes up behind you.",
    },
    {
      skill: "Arcana",
      label: "Decipher the old magic",
      success: "The sigils give up their meaning.",
      failure: "The magic flares and bites back.",
    },
    {
      skill: "Nature",
      label: "Read the land",
      success: "The land itself shows you the safe way.",
      failure: "The land fights you every step.",
    },
    {
      skill: "Religion",
      label: "Recall the old rites",
      success: "You know which offering opens the way.",
      failure: "You disturb something that should have slept.",
    },
  ],
};
export function offlineStoryline(bp) {
  const rng = createRng(`${bp.seedCode}|offline`);
  const world = WORLD_BY_ID[bp.worldId];
  const dim = DIMENSION_BY_ID[bp.dimensionId];
  const faction = FACTION_BY_ID[bp.factionId];
  const boss = BOSS_BY_ID[bp.bossId];
  const tone = TONE_BY_ID[bp.toneId];
  const twist = TWIST_BY_ID[bp.twistId];
  const villain = bp.villain.name;
  const motive = rng.pick(boss.motives);
  const lair = bp.scenes[bp.scenes.length - 1].locationName;
  const firstLoc = bp.scenes[0].locationName;
  const party = bp.heroIds.map((id) => HERO_BY_ID[id]);
  const dimMid = dim.name.replace(/^The /, "the ");
  const twistLine = {
    "patron-secret": "Whoever hires you is not telling the whole truth.",
    "ticking-clock": `Whatever ${villain} is planning, it completes soon.`,
    "rival-party": "Another band of adventurers is already on the trail.",
    "sympathetic-villain": `Some say ${villain} has good reasons.`,
    "cursed-prize": "The prize at the end of this road is said to be cursed.",
    "wrong-monster": `Not everyone believes ${villain} is the real threat.`,
    "storm-front": "A storm has closed the roads and emptied the healers' shelves.",
    "old-debt": `One of you has crossed paths with ${villain} before.`,
    "two-fronts": "You are not the only ones hunting this enemy.",
    hostage: `${villain} has taken someone who cannot fight back.`,
    "bleed-through": `${cap(dimMid)} is leaking into the world, and the land is changing.`,
    ambush: "They know you are coming.",
  };
  const g = {
    villain: [villain],
    world: [world.name],
    lair: [lair],
    faction: [faction.name],
    omen: faction.omens,
    loot: faction.loot,
    seed: world.conflictSeeds,
    dimseed: dim.conflictSeeds,
    feature: boss.lairFeatures,
    hazard: world.hazards,
    dread:
      tone.id === "whimsical"
        ? ["an absurd but genuine danger", "trouble wearing a silly hat"]
        : tone.id === "heroic"
          ? ["a threat only heroes can stop", "a darkness gathering at the edges"]
          : ["a creeping wrongness", "a dread no one will name"],
    title: [
      `The #titleNoun# of ${/^the /i.test(villain) ? villain.replace(/^The /, "the ") : villain.split(" ")[0]}`,
      `#titleAdj# ${lair.replace(/^the /i, "the ")}`,
      `${cap(world.name.replace(/^The /, ""))}: The #titleNoun#`,
    ],
    titleNoun: ["Shadow", "Bargain", "Last Hymn", "Hunger", "Gambit", "Reckoning", "Long Night"],
    titleAdj: ["Beneath", "Return to", "The Fall of", "Ashes of", "Echoes of"],
  };
  const npcLines = bp.npcs.map((n) => {
    const trope = TROPE_BY_ID[n.tropeId];
    return {
      id: n.id,
      name: n.name,
      look: rng.pick([
        "weathered hands and a careful smile",
        "a mended cloak and restless eyes",
        "ink-stained fingers and a nervous laugh",
        "a soldier's posture and a gentle voice",
        "too much jewelry and too little sleep",
        "a scar they never explain",
      ]),
      want:
        rng.pick(trope?.motivations ?? ["to survive this"]).replace(/^./, (c) => c.toUpperCase()) +
        ".",
      secret: rng.pick([
        `They once struck a deal with ${villain}.`,
        `They know where ${lair} is, and are afraid to say.`,
        "They are protecting someone in the faction.",
        "They caused the first trouble, by accident.",
        `They are being watched by ${faction.name}.`,
      ]),
      voice: rng.pick([
        "Speaks in short, clipped sentences.",
        "Answers questions with questions.",
        "Laughs at the wrong moments.",
        "Never uses anyone's name.",
        "Quotes proverbs, mostly wrong.",
      ]),
    };
  });
  const clueText = (pointsTo) => {
    if (pointsTo === "lair")
      return cap(
        rng
          .pick([
            `A map fragment marks ${lair} with the faction's sign.`,
            `Fresh tracks and #omen# lead toward ${lair}.`,
            `A captured messenger carries orders to regroup at ${lair}.`,
            `An old legend says ${villain} cannot leave ${lair} for long.`,
            `The same symbol keeps appearing, and it is carved above the entrance to ${lair}.`,
          ])
          .replace(/#omen#/g, rng.pick(faction.omens)),
      );
    if (pointsTo === "villain") return `${villain} wants ${motive}, and something here proves it.`;
    return rng.pick([
      "Someone close to the party has been passing information to the enemy.",
      twistLine[twist.id] ?? "Not everything here is what it seems.",
      `The boundary with ${dimMid} is thinner here than it should be.`,
    ]);
  };
  const clues = bp.clues.map((c) => ({ id: c.id, text: clueText(c.pointsTo) }));
  const sceneText = (s, i) => {
    const npcs = bp.npcs.filter((n) => s.npcIds.includes(n.id));
    const time = { dawn: "Dawn light", day: "Daylight", dusk: "Dusk", night: "Night" }[s.timeOfDay];
    const base = {
      id: s.id,
      title: "",
      readAloud: "",
      objective: "",
      approaches: [],
      combatIntro: "",
      terrain: "",
    };
    if (s.kind === "combat" || s.kind === "boss") {
      const enemies = describeEncounter(s.encounter?.monsterIds ?? []);
      base.title =
        s.kind === "boss"
          ? `${villain} at ${s.locationName}`
          : rng.pick([
              `Ambush at ${s.locationName}`,
              `Steel at ${s.locationName}`,
              `Trouble on the way to ${s.locationName}`,
            ]);
      base.readAloud =
        s.kind === "boss"
          ? `${time} at ${s.locationName}. ${cap(rng.pick(boss.lairFeatures))}. ${villain} turns to face you: "${rng.pick(
              [
                "You came all this way to die?",
                "At last. I was beginning to think you were afraid.",
                "You are too late, but you may watch.",
              ],
            )}"`
          : `${time} over ${s.locationName}. ${cap(rng.pick(faction.omens))}, and then ${faction.name.replace(/^The /, "the ")} ${rng.pick(
              ["burst from cover", "close in from every side", "block the only way forward"],
            )}.`;
      base.objective =
        s.kind === "boss"
          ? `Defeat ${villain} before ${lower(motive)} comes to pass.`
          : `Survive and drive off ${enemies}.`;
      base.combatIntro =
        s.kind === "boss"
          ? `${villain} raises a hand, and ${faction.name} answers.`
          : `Weapons out: ${enemies}!`;
      base.terrain = rng.pick([
        "Uneven footing and broken cover",
        "Narrow ground with a sheer drop",
        "Scattered cover and poor light",
        "Wide open ground with nowhere to hide",
      ]);
      return base;
    }
    const approaches = rng
      .shuffle(APPROACHES[s.kind])
      .slice(0, 3)
      .map((a, j) => ({
        id: `${s.id}a${j + 1}`,
        label: a.label,
        skill: a.skill,
        dc: rng.pick([10, 12, 13, 15]),
        success: a.success,
        failure: a.failure,
      }));
    const who = npcs[0];
    if (s.kind === "social") {
      base.title = who ? `${who.name} at ${s.locationName}` : `Voices at ${s.locationName}`;
      base.readAloud = `${time} at ${s.locationName}. ${who ? `${who.name}, ${npcLines.find((n) => n.id === who.id)?.look}, ` : "A wary local "}${rng.pick(
        [
          "waits for you as if expecting bad news",
          "pretends not to see you come in",
          "is already arguing with someone when you arrive",
        ],
      )}. ${cap(expand(rng, g, "seed"))}.`;
      base.objective = `Learn what ${who ? `${who.name} knows` : "the locals know"} about ${villain}.`;
    } else {
      base.title = rng.pick([
        `Into ${s.locationName}`,
        `The Secret of ${s.locationName}`,
        `Searching ${s.locationName}`,
      ]);
      base.readAloud = `${time}. ${cap(s.locationName)} ${rng.pick([
        "looms ahead, quieter than it should be",
        "is half-swallowed by the landscape",
        "shows signs that someone came through recently",
      ])}. Every step here is a risk: ${rng.pick(world.hazards)}.`;
      base.objective = `Find a way through ${s.locationName} and uncover what ${faction.name} left behind.`;
    }
    base.approaches = approaches;
    return base;
  };
  const heroNames = party.map((h) => h.name.split(" ")[0]);
  return {
    title: cap(expand(rng, g, "title")).slice(0, 70),
    logline: `${cap(villain)} wants to ${motive}. In ${world.name.replace(/^The /, "the ")}${dim.id !== "waking-world" ? `, where ${dimMid} bleeds through,` : ""} only ${heroNames.slice(0, -1).join(", ")}${heroNames.length > 1 ? " and " : ""}${heroNames[heroNames.length - 1]} stand in the way.`,
    hook: `${cap(expand(rng, g, "seed"))}. ${cap(rng.pick(faction.omens))}: signs like that are everywhere near ${firstLoc}, and everyone whispers the same name, ${villain}. ${twistLine[twist.id] ?? ""}`.trim(),
    villain: {
      name: villain,
      motive: cap(motive) + ".",
      method: `Uses ${faction.name.replace(/^The /, "the ")} to ${lower(rng.pick(faction.motives))}.`,
      secret: rng.pick([
        `${villain} is bound to ${lair} and weakens away from it.`,
        `${villain} was once a protector of ${world.name}.`,
        `${villain} is being used by something older.`,
      ]),
      taunts: [
        boss.phases[0]?.taunt ?? "Is that all?",
        boss.phases[1]?.taunt ?? "Enough!",
        "You will not be remembered.",
      ],
    },
    npcs: npcLines,
    clues,
    scenes: bp.scenes.map(sceneText),
    epilogue: {
      victory: `${villain} falls, and peace returns to ${world.name.replace(/^The /, "the ")}. ${cap(rng.pick(faction.loot))} is yours, and people will tell this story at ${firstLoc} for years.`,
      defeat: `${villain} prevails, for now. The heroes are driven back from ${lair}, battered but alive, and ${lower(motive)} draws one step closer.`,
    },
    threads: [
      `Who told ${villain} the heroes were coming?`,
      `${cap(rng.pick(dim.conflictSeeds))}.`,
    ],
  };
}

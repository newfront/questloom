/** A dimension rule's mechanical effect (absent for flavor-only rules). */
export type DimensionEffect =
  | { kind: "checkMode"; skills: string[]; mode: "advantage" | "disadvantage" }
  | { kind: "doom"; perFailure: number }
  | { kind: "healing"; multiplier: number }
  | { kind: "resist"; side: "heroes" | "enemies"; types: string[] }
  | { kind: "tempHp"; side: "heroes" | "enemies"; dice: string }
  | { kind: "damageRider"; side: "heroes" | "enemies"; damage: string; type: string }
  | { kind: "potions"; delta: number }
  | { kind: "startStatus"; side: "heroes" | "enemies"; status: string; rounds: number };

export interface DimensionRule {
  id: string;
  name: string;
  text: string;
  effect?: DimensionEffect;
}

export interface Dimension {
  id: string;
  name: string;
  summary: string;
  rules: DimensionRule[];
  visuals: {
    tint: string;
    tintStrength: number;
    saturation: number;
    brightness: number;
    fog: string;
    fogDensity: number;
    particles: string[];
    sky?: { top: string; bottom: string };
    light?: string;
    float?: number;
    stars?: boolean;
  };
  conflictSeeds: string[];
  /** Which published setting element this generic stand-in replaces (kept generic on purpose). */
  ipNote?: string;
}

export const DIMENSIONS: Dimension[] = [
  {
    id: "waking-world",
    name: "The Waking World",
    summary: "The ordinary mortal realm. No strange rules, just the world as it is.",
    rules: [
      { id: "baseline", name: "Solid Ground", text: "No planar effects. A good first adventure." },
    ],
    visuals: {
      tint: "#ffffff",
      tintStrength: 0,
      saturation: 1,
      brightness: 1,
      fog: "#ffffff",
      fogDensity: 0.12,
      particles: [],
    },
    conflictSeeds: [
      "something from another realm has slipped through",
      "an old treaty between peoples is breaking",
    ],
  },
  {
    id: "bright-echo",
    name: "The Bright Echo",
    summary: "A twilit, too-vivid echo of the world where emotions shape the land and time slips.",
    rules: [
      {
        id: "vivid-hearts",
        name: "Vivid Hearts",
        text: "The land answers feeling: Persuasion and Performance checks have Advantage.",
        effect: { kind: "checkMode", skills: ["Persuasion", "Performance"], mode: "advantage" },
      },
      {
        id: "time-slips",
        name: "Time Slips",
        text: "Every failed check costs extra time: the doom clock ticks twice.",
        effect: { kind: "doom", perFailure: 2 },
      },
    ],
    visuals: {
      tint: "#ff9de2",
      tintStrength: 0.2,
      saturation: 1.35,
      brightness: 1.06,
      fog: "#ffd6f5",
      fogDensity: 0.25,
      particles: ["petals", "fireflies"],
      sky: { top: "#7d5ab5", bottom: "#ffb3e6" },
      light: "#ffe8f8",
    },
    conflictSeeds: [
      "a fey noble has stolen a mortal's name",
      "a festival that never ends",
      "a bargain made in a dream comes due",
    ],
    ipNote: "Generic stand-in for the Feywild.",
  },
  {
    id: "the-dim",
    name: "The Dim",
    summary: "A sunless, colorless echo of the world where despair seeps into the bones.",
    rules: [
      {
        id: "despair",
        name: "Despair",
        text: "Hope runs thin: all healing is halved.",
        effect: { kind: "healing", multiplier: 0.5 },
      },
      {
        id: "long-shadows",
        name: "Long Shadows",
        text: "Foes here resist necrotic and cold damage.",
        effect: { kind: "resist", side: "enemies", types: ["necrotic", "cold"] },
      },
    ],
    visuals: {
      tint: "#4b4f6b",
      tintStrength: 0.35,
      saturation: 0.35,
      brightness: 0.72,
      fog: "#2a2d3e",
      fogDensity: 0.55,
      particles: ["ash", "wisps"],
      sky: { top: "#12131c", bottom: "#3a3d52" },
      light: "#9aa3c7",
    },
    conflictSeeds: [
      "the dead remember too much here",
      "a grieving ruler built a kingdom of mourning",
      "the party's shadows are going missing",
    ],
    ipNote: "Generic stand-in for the Shadowfell.",
  },
  {
    id: "silver-expanse",
    name: "The Silver Expanse",
    summary: "A silvery sea of thought where islands of stone drift and minds are armor.",
    rules: [
      {
        id: "thought-armor",
        name: "Thought as Armor",
        text: "Heroes start each fight with 1d8 temporary HP.",
        effect: { kind: "tempHp", side: "heroes", dice: "1d8" },
      },
      {
        id: "weightless",
        name: "Weightless",
        text: "Athletics and Acrobatics checks have Advantage.",
        effect: { kind: "checkMode", skills: ["Athletics", "Acrobatics"], mode: "advantage" },
      },
    ],
    visuals: {
      tint: "#9aa4ff",
      tintStrength: 0.22,
      saturation: 0.8,
      brightness: 1,
      fog: "#c9d1de",
      fogDensity: 0.3,
      particles: ["stars", "motes"],
      sky: { top: "#0d1030", bottom: "#3b3f6a" },
      stars: true,
      float: 8,
      light: "#e8ecff",
    },
    conflictSeeds: [
      "a dead god's body drifts close",
      "a silver cord has been cut",
      "a ship of thought-pirates is hunting dreamers",
    ],
    ipNote: "Generic stand-in for the Astral Plane.",
  },
  {
    id: "realm-of-flame",
    name: "The Realm of Flame",
    summary: "Seas of fire and cinder plains; the air itself bites.",
    rules: [
      {
        id: "searing-air",
        name: "Searing Air",
        text: "Every enemy hit deals an extra 1d4 fire damage.",
        effect: { kind: "damageRider", side: "enemies", damage: "1d4", type: "fire" },
      },
      {
        id: "boiling-draughts",
        name: "Boiling Draughts",
        text: "The heat spoils supplies: the party starts with one fewer potion.",
        effect: { kind: "potions", delta: -1 },
      },
    ],
    visuals: {
      tint: "#ff6a2a",
      tintStrength: 0.3,
      saturation: 1.15,
      brightness: 0.95,
      fog: "#8a1e0c",
      fogDensity: 0.35,
      particles: ["embers", "ash"],
      sky: { top: "#3b0a06", bottom: "#d2451e" },
      light: "#ffb070",
    },
    conflictSeeds: [
      "a brass citadel is selling souls by weight",
      "a fire lord wants a mortal kingdom as a hearth",
      "the sun of this realm is dying",
    ],
    ipNote: "Generic stand-in for the Elemental Plane of Fire.",
  },
  {
    id: "realm-of-tide",
    name: "The Realm of Tide",
    summary: "Boundless water lit from nowhere; reefs, drowned citadels and crushing calm.",
    rules: [
      {
        id: "drowned-fire",
        name: "Drowned Fire",
        text: "Everything here resists fire damage.",
        effect: { kind: "resist", side: "enemies", types: ["fire"] },
      },
      {
        id: "heavy-water",
        name: "Heavy Water",
        text: "Athletics checks have Disadvantage.",
        effect: { kind: "checkMode", skills: ["Athletics"], mode: "disadvantage" },
      },
    ],
    visuals: {
      tint: "#1b7f8f",
      tintStrength: 0.4,
      saturation: 0.9,
      brightness: 0.82,
      fog: "#0f5c7a",
      fogDensity: 0.5,
      particles: ["bubbles", "motes"],
      sky: { top: "#062a40", bottom: "#1b7f8f" },
      float: 4,
      light: "#9ff2e0",
    },
    conflictSeeds: [
      "a drowned city wants its sky back",
      "the tides are being stolen",
      "a leviathan is migrating through a kingdom",
    ],
    ipNote: "Generic stand-in for the Elemental Plane of Water.",
  },
  {
    id: "gearfields",
    name: "The Gearfields",
    summary: "Interlocking clockwork plains where order is law and time is measured in ticks.",
    rules: [
      {
        id: "tick-tock",
        name: "Tick-Tock",
        text: "Every failed check ticks the doom clock twice.",
        effect: { kind: "doom", perFailure: 2 },
      },
      {
        id: "brass-bulwark",
        name: "Brass Bulwark",
        text: "Enemies start each fight with 1d6 temporary HP.",
        effect: { kind: "tempHp", side: "enemies", dice: "1d6" },
      },
    ],
    visuals: {
      tint: "#c7b88a",
      tintStrength: 0.25,
      saturation: 0.85,
      brightness: 1,
      fog: "#a08b5b",
      fogDensity: 0.3,
      particles: ["sparks", "dust"],
      sky: { top: "#3e3a35", bottom: "#c7b88a" },
      light: "#f2a541",
    },
    conflictSeeds: [
      "one gear stopped and the plane is unraveling",
      'a perfect city wants to "correct" a messy mortal town',
      "a clock counts down to something",
    ],
    ipNote: "Generic stand-in for Mechanus.",
  },
  {
    id: "endless-pit",
    name: "The Endless Pit",
    summary: "Bottomless layers of corruption that feed on fear.",
    rules: [
      {
        id: "dread",
        name: "Dread",
        text: "Heroes enter each fight Shaken (Disadvantage on their first attack).",
        effect: { kind: "startStatus", side: "heroes", status: "shaken", rounds: 1 },
      },
      {
        id: "corruption",
        name: "Corruption",
        text: "Enemies start each fight with 1d8 temporary HP.",
        effect: { kind: "tempHp", side: "enemies", dice: "1d8" },
      },
    ],
    visuals: {
      tint: "#6b1a12",
      tintStrength: 0.35,
      saturation: 1.1,
      brightness: 0.8,
      fog: "#3d0c0c",
      fogDensity: 0.5,
      particles: ["embers", "ash"],
      sky: { top: "#140303", bottom: "#6b1a12" },
      light: "#ff8a5c",
    },
    conflictSeeds: [
      "a demon lord bought a mortal city's debts",
      "a sealed gate is cracking",
      "a hero's sibling made a deal down here",
    ],
    ipNote: "Generic stand-in for the Abyss.",
  },
  {
    id: "the-dreaming",
    name: "The Dreaming",
    summary: "A realm shaped by sleepers' minds: stairs to nowhere, kind impossible skies.",
    rules: [
      {
        id: "dream-logic",
        name: "Dream Logic",
        text: "Healing is stronger here (x1.5).",
        effect: { kind: "healing", multiplier: 1.5 },
      },
      {
        id: "lucid",
        name: "Lucid",
        text: "Insight and Arcana checks have Advantage.",
        effect: { kind: "checkMode", skills: ["Insight", "Arcana"], mode: "advantage" },
      },
    ],
    visuals: {
      tint: "#c6b4e3",
      tintStrength: 0.25,
      saturation: 1.2,
      brightness: 1.05,
      fog: "#f4c6d7",
      fogDensity: 0.3,
      particles: ["petals", "stars"],
      sky: { top: "#6a5acd", bottom: "#f4c6d7" },
      float: 5,
      light: "#fff0f8",
    },
    conflictSeeds: [
      "a nightmare is eating a sleeper's memories",
      "an entire town fell asleep at once",
      "the party is dreaming the same dream",
    ],
  },
];
export const DIMENSION_BY_ID = Object.fromEntries(DIMENSIONS.map((d) => [d.id, d]));

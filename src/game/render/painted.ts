// Painted backdrops: layered gouache scenes in assets/backdrops/<world>/<location>-<time>/, one
// WebP per stage band (sky, far, mid, near, ground, fg) plus light painted on black (aurora),
// drawn additively. scratch/art-lab/process-backdrops.mjs sizes each layer to its band (see
// backdrop.ts BANDS), so a layer's bottom edge sits on its band's bottom line. Indoor scenes
// (caves, vaults, the whole Underreach) have no time: assets/backdrops/<world>/<location>/,
// with a back wall in place of the sky.
//
// With the painted art style, the stage uses the best painted scene for a world, location and
// time, graded for the dimension; scenes without painted art keep the procedural backdrop.
import { ART_STYLE, type ArtStyle } from "../assets";

const urls = import.meta.glob<string>("../../../assets/backdrops/*/*/*.webp", {
  eager: true,
  query: "?url",
  import: "default",
});

export const PAINTED_LAYERS = ["sky", "aurora", "far", "mid", "near", "ground", "fg"] as const;
export type PaintedLayer = (typeof PAINTED_LAYERS)[number];
export interface PaintedSet {
  /** `<world>/<location>-<time>`, e.g. "frostmarch/wilds-night", or `<world>/<location>` indoors. */
  id: string;
  world: string;
  location: string;
  /** The time it's painted at; undefined indoors, where it doesn't change. */
  time?: string;
  /** Underground or under a roof: no sky, no weather from above, lit by torches and glows. */
  indoor: boolean;
  layers: Partial<Record<PaintedLayer, string>>;
}

export const PAINTED_SETS: Record<string, PaintedSet> = {};
for (const [path, url] of Object.entries(urls)) {
  const m = path.match(/backdrops\/([^/]+)\/([a-z]+)(?:-(dawn|day|dusk|night))?\/([a-z]+)\.webp$/);
  if (!m || !(PAINTED_LAYERS as readonly string[]).includes(m[4])) continue;
  const [, world, location, time, layer] = m;
  const id = time ? `${world}/${location}-${time}` : `${world}/${location}`;
  (PAINTED_SETS[id] ??= { id, world, location, time, indoor: !time, layers: {} }).layers[
    layer as PaintedLayer
  ] = url;
}

/** A scene's lighting and effects beyond its world's: what the painting shows. */
export interface PaintedMood {
  /** Accent light color (windows, lamps, ice glints); defaults to the world's accent. */
  accent?: string;
  /** Extra particle kinds (atmosphere.ts RECIPES), after the dimension's and the weather. */
  particles?: string[];
  /**
   * Accent lights along the lane (world x), when dark. None by default: a painting's light is
   * painted in, and pools in the wrong places muddy it.
   */
  lights?: number[];
}
export const PAINTED_MOODS: Record<string, PaintedMood> = {
  // Aurora light catching the snow, here and there.
  "frostmarch/wilds-night": { particles: ["twinkle"], lights: [700, 1900] },
  "frostmarch/settlement-dusk": { accent: "#ffb35c" },
  "frostmarch/cavern": { particles: ["motes"], lights: [600, 1700] },
  "frostmarch/lair": { particles: ["motes"], lights: [1280] },
  "hollowmere/lair-night": { accent: "#ffd27a", particles: ["wisps"] },
  "hollowmere/cavern": { accent: "#ffcf7a", lights: [500, 1500, 2300] },
  "verdant-kingdoms/cavern": { accent: "#e8d98a", particles: ["motes"] },
  "verdant-kingdoms/lair": { accent: "#ffc45c", lights: [600, 1900] },
  "cinder-wastes/cavern": { lights: [400, 1300, 2200] },
  "cinder-wastes/lair-night": { lights: [800, 1800] },
  "sunscour/cavern": { accent: "#7fe0d8", particles: ["motes"] },
  "sunscour/lair": { accent: "#ffb45c", lights: [500, 1400, 2300] },
  "underreach/settlement": { accent: "#ffcf7a", lights: [500, 1500, 2300] },
  "underreach/wilds": { lights: [700, 1900] },
  "underreach/cavern": { lights: [600, 1700] },
  "underreach/shore": { accent: "#ffcf7a", lights: [900] },
  "underreach/temple": { lights: [1280] },
  "underreach/lair": { lights: [800, 1800] },
  "skyreach/lair-night": { accent: "#9fd8ff", particles: ["rain"], lights: [700, 1900] },
  "sunken-archipelago/cavern": { accent: "#7ff0e0", lights: [700, 1800] },
  "sunken-archipelago/lair-night": { accent: "#ffcf7a", lights: [1200] },
  "crossway/settlement-dusk": { accent: "#ffc46b", lights: [500, 1400, 2200] },
  "crossway/camp-dusk": { accent: "#ffc46b", lights: [900, 1900] },
  "crossway/cavern": { accent: "#9fe8a0", lights: [600, 1700] },
  "crossway/lair": { accent: "#ffd27a", lights: [1280] },
};

/** Texture key of a painted layer (shared between scenes that use the same file). */
export const paintedKey = (url: string) => `pb:${url}`;

/** For each time of day, the painted times to use, best first. */
const TIME_ORDER: Record<string, string[]> = {
  dawn: ["dawn", "day", "dusk", "night"],
  day: ["day", "dawn", "dusk", "night"],
  dusk: ["dusk", "night", "dawn", "day"],
  night: ["night", "dusk", "dawn", "day"],
};
/** Outdoor locations may borrow a world's wilds scene; caverns and lairs need their own. */
const BORROWS_WILDS = new Set(["wilds", "road", "shore", "ruins", "temple", "settlement", "camp"]);
/** With no location (the Campaign Designer), a world shows its countryside, else its town. */
const DEFAULT_LOCATIONS = ["wilds", "road", "settlement"];

/** The painted scene for a stage environment, or null for the procedural backdrop. */
export function paintedSetFor(
  world: string,
  location: string | undefined,
  time: string,
  style: ArtStyle = ART_STYLE,
): PaintedSet | null {
  if (style !== "painted") return null;
  const usable = Object.values(PAINTED_SETS).filter(
    (s) => s.world === world && s.layers.sky && s.layers.ground,
  );
  const at = (l: string) => usable.filter((s) => s.location === l);
  const pool = location
    ? at(location).length
      ? at(location)
      : BORROWS_WILDS.has(location)
        ? at("wilds")
        : []
    : (DEFAULT_LOCATIONS.map(at).find((sets) => sets.length) ?? []);
  const order = TIME_ORDER[time] ?? TIME_ORDER.day;
  // An indoor scene suits any time of day.
  const rank = (s: PaintedSet) => (s.time ? order.indexOf(s.time) : 0);
  return [...pool].sort((a, b) => rank(a) - rank(b) || (a.id < b.id ? -1 : 1))[0] ?? null;
}

/**
 * A color grade for painted layers: tints mixed in (in order), then saturation and brightness
 * multipliers, and for the sky a top-to-bottom gradient mixed in.
 */
export interface Grade {
  tints: { color: string; amount: number }[];
  saturation: number;
  brightness: number;
  sky?: { top: string; bottom: string; amount: number };
}
interface DimensionVisuals {
  tint: string;
  tintStrength: number;
  saturation: number;
  brightness: number;
  sky?: { top: string; bottom: string };
}

/** Shifts a painting toward another time of day (a day scene shown at night, say). */
function timeShift(painted: string, wanted: string) {
  if (painted === wanted) return null;
  switch (wanted) {
    case "night":
      return painted === "dusk"
        ? { color: "#1b2a52", amount: 0.25, brightness: 0.75, saturation: 0.85 }
        : { color: "#1b2a52", amount: 0.4, brightness: 0.6, saturation: 0.8 };
    case "dusk":
      return painted === "night"
        ? { color: "#ff8a5c", amount: 0.08, brightness: 1.08, saturation: 1 }
        : { color: "#7a4b8f", amount: 0.22, brightness: 0.85, saturation: 1 };
    case "dawn":
      return {
        color: "#ff9e7a",
        amount: 0.16,
        brightness: painted === "day" ? 0.97 : 1.05,
        saturation: 1,
      };
    default:
      // A darker painting shown by day stays as painted: lifting it would only look washed out.
      return null;
  }
}

/** The grade for a painted scene in a dimension at a time of day; null when it's shown as painted. */
export function paintedGrade(
  set: PaintedSet,
  time: string,
  visuals?: DimensionVisuals,
): Grade | null {
  const g: Grade = { tints: [], saturation: 1, brightness: 1 };
  // Indoors, the time of day changes nothing.
  const shift = set.indoor ? null : timeShift(set.time, time);
  if (shift) {
    g.tints.push({ color: shift.color, amount: shift.amount });
    g.saturation *= shift.saturation;
    g.brightness *= shift.brightness;
  }
  if (visuals) {
    if (visuals.tintStrength > 0)
      g.tints.unshift({ color: visuals.tint, amount: visuals.tintStrength });
    g.saturation *= visuals.saturation;
    g.brightness *= visuals.brightness;
    if (visuals.sky) g.sky = { ...visuals.sky, amount: 0.55 };
  }
  const plain = !g.tints.length && g.saturation === 1 && g.brightness === 1 && !g.sky;
  return plain ? null : g;
}

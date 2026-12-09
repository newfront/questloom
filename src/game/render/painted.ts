// Painted backdrops: layered gouache scenes in assets/backdrops/<world>/<location>-<time>/, one
// WebP per stage band (sky, far, mid, near, ground, fg) plus light painted on black (aurora),
// drawn additively. scratch/art-lab/process-backdrops.mjs sizes each layer to its band (see
// backdrop.ts BANDS), so a layer's bottom edge sits on its band's bottom line.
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
  /** `<world>/<location>-<time>`, e.g. "frostmarch/wilds-night". */
  id: string;
  world: string;
  location: string;
  time: string;
  layers: Partial<Record<PaintedLayer, string>>;
}

export const PAINTED_SETS: Record<string, PaintedSet> = {};
for (const [path, url] of Object.entries(urls)) {
  const m = path.match(/backdrops\/([^/]+)\/([a-z-]+)-(dawn|day|dusk|night)\/([a-z]+)\.webp$/);
  if (!m || !(PAINTED_LAYERS as readonly string[]).includes(m[4])) continue;
  const [, world, location, time, layer] = m;
  const id = `${world}/${location}-${time}`;
  (PAINTED_SETS[id] ??= { id, world, location, time, layers: {} }).layers[layer as PaintedLayer] =
    url;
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
const BORROWS_WILDS = new Set(["wilds", "road", "shore", "ruins", "temple", "settlement"]);

/** The painted scene for a stage environment, or null for the procedural backdrop. */
export function paintedSetFor(
  world: string,
  location: string | undefined,
  time: string,
  style: ArtStyle = ART_STYLE,
): PaintedSet | null {
  if (style !== "painted") return null;
  const loc = location ?? "wilds";
  const usable = Object.values(PAINTED_SETS).filter(
    (s) => s.world === world && s.layers.sky && s.layers.ground,
  );
  const at = (l: string) => usable.filter((s) => s.location === l);
  const pool = at(loc).length ? at(loc) : BORROWS_WILDS.has(loc) ? at("wilds") : [];
  const order = TIME_ORDER[time] ?? TIME_ORDER.day;
  const rank = (s: PaintedSet) => order.indexOf(s.time);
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
  const shift = timeShift(set.time, time);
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

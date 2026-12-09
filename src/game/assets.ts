// Character art in two styles that share one frame per art ID, so positions, shadows and labels
// don't depend on the style:
// - "painted" (the default): gouache sprites, 2× WebP bitmaps in assets/gouache/
// - "classic": the original vector art, SVGs in assets/characters/
// A painted sprite that's missing falls back to the classic one.
const svgUrls = import.meta.glob<string>("../../assets/characters/*/*.svg", {
  eager: true,
  query: "?url",
  import: "default",
});
const paintedUrls = import.meta.glob<string>("../../assets/gouache/*/*.webp", {
  eager: true,
  query: "?url",
  import: "default",
});
const SIZES: Record<string, [number, number]> = {
  "enemies/owlbear": [384, 384],
  "enemies/gelatinous-cube": [384, 384],
  "enemies/troll": [384, 384],
  "enemies/lich": [320, 384],
  "enemies/red-dragon": [640, 480],
};
/** Texture pixels per frame unit for the painted sprites (crisper brushwork on big screens). */
const PAINTED_RES = 2;

export type ArtStyle = "painted" | "classic";
export const ART_STYLES: Record<ArtStyle, string> = { painted: "Painted", classic: "Classic" };
const STYLE_KEY = "questloom:art";
const isStyle = (v: unknown): v is ArtStyle => v === "painted" || v === "classic";

/** The page's art style: `?art=painted|classic` (remembered), else the last choice, else painted. */
function pageStyle(): ArtStyle {
  try {
    const asked = new URLSearchParams(location.search).get("art");
    if (isStyle(asked)) {
      localStorage.setItem(STYLE_KEY, asked);
      return asked;
    }
    const kept = localStorage.getItem(STYLE_KEY);
    if (isStyle(kept)) return kept;
  } catch {}
  return "painted";
}
/** The art style this page loaded; the stage's textures are fixed once loaded. */
export const ART_STYLE: ArtStyle = pageStyle();

/** Remembers a style for the next page load (the gallery's toggle). */
export function rememberArtStyle(style: ArtStyle) {
  try {
    localStorage.setItem(STYLE_KEY, style);
  } catch {}
}

/** A character's art: texture key, URL and the frame it fills, in this page's style. */
export interface ArtInfo {
  id: string;
  key: string;
  url: string;
  /** The frame, in units: 256×320 for most characters. */
  w: number;
  h: number;
  /** Feet position as a fraction of height (feet sit 20 units above the bottom edge). */
  originY: number;
  /** "svg" is rasterized at w×h; "image" is a bitmap at res× that. */
  format: "svg" | "image";
  /** Texture pixels per frame unit. */
  res: number;
  style: ArtStyle;
}

const svgUrlOf = (id: string) => svgUrls[`../../assets/characters/${id}.svg`];
const paintedUrlOf = (id: string) => paintedUrls[`../../assets/gouache/${id}.webp`];
/** The URL of an art ID in a given style (painted falls back to classic). */
export const artUrl = (id: string, style: ArtStyle) =>
  (style === "painted" && paintedUrlOf(id)) || svgUrlOf(id);

export const ART: Record<string, ArtInfo> = {};
for (const path of Object.keys(svgUrls)) {
  const m = path.match(/characters\/((?:heroes|enemies)\/[^/]+)\.svg$/);
  if (!m) continue;
  const id = m[1];
  const [w, h] = SIZES[id] ?? [256, 320];
  const painted = ART_STYLE === "painted" ? paintedUrlOf(id) : undefined;
  ART[id] = {
    id,
    key: `art:${id}`,
    url: painted ?? svgUrlOf(id),
    w,
    h,
    originY: (h - 20) / h,
    format: painted ? "image" : "svg",
    res: painted ? PAINTED_RES : 1,
    style: painted ? "painted" : "classic",
  };
}
/** World scale for character art: a 240-unit-tall human renders about 180 px on a 720 px stage. */
export const ART_SCALE = 0.74;

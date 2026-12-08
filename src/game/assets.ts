const urls = import.meta.glob<string>("../../assets/characters/*/*.svg", {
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
/** A character's art: texture key, URL and the size its SVG is rasterized at. */
export interface ArtInfo {
  id: string;
  key: string;
  url: string;
  w: number;
  h: number;
  /** Feet position as a fraction of height (feet sit 20 units above the bottom edge). */
  originY: number;
}
export const ART: Record<string, ArtInfo> = {};
for (const [path, url] of Object.entries(urls)) {
  const m = path.match(/characters\/((?:heroes|enemies)\/[^/]+)\.svg$/);
  if (!m) continue;
  const id = m[1];
  const [w, h] = SIZES[id] ?? [256, 320];
  ART[id] = { id, key: `art:${id}`, url, w, h, originY: (h - 20) / h };
}
/** World scale for character art: a 240-unit-tall human renders about 180 px on a 720 px stage. */
export const ART_SCALE = 0.74;

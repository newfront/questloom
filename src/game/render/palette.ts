type Rgb = [number, number, number];

function hexToRgb(hex: string): Rgb {
  const h = hex.replace("#", "");
  const n = parseInt(
    h.length === 3
      ? h
          .split("")
          .map((c) => c + c)
          .join("")
      : h,
    16,
  );
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function rgbToHex([r, g, b]: Rgb) {
  return (
    "#" +
    [r, g, b]
      .map((v) =>
        Math.max(0, Math.min(255, Math.round(v)))
          .toString(16)
          .padStart(2, "0"),
      )
      .join("")
  );
}
export const hexToInt = (hex) => parseInt(hex.replace("#", ""), 16);
export function mix(a, b, t) {
  const A = hexToRgb(a);
  const B = hexToRgb(b);
  return rgbToHex([A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t]);
}
function rgbToHsl([r, g, b]: Rgb): Rgb {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b),
    min = Math.min(r, g, b);
  let h = 0,
    s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h /= 6;
  }
  return [h, s, l];
}
function hslToRgb([h, s, l]: Rgb): Rgb {
  if (s === 0) return [l * 255, l * 255, l * 255];
  const hue = (p, q, t) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 0.5) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [hue(p, q, h + 1 / 3) * 255, hue(p, q, h) * 255, hue(p, q, h - 1 / 3) * 255];
}
function adjust(hex, o) {
  const [h, s, l] = rgbToHsl(hexToRgb(hex));
  return rgbToHex(
    hslToRgb([
      (h + (o.hue ?? 0) + 1) % 1,
      Math.max(0, Math.min(1, s * (o.sat ?? 1))),
      Math.max(0, Math.min(1, l * (o.light ?? 1))),
    ]),
  );
}
export const lighten = (hex, t) => mix(hex, "#ffffff", t);
export const darken = (hex, t) => mix(hex, "#000000", t);
const KEYS = [
  "skyTop",
  "skyBottom",
  "far",
  "mid",
  "near",
  "ground",
  "groundDark",
  "accent",
  "fog",
  "light",
];
/** Applies a dimension's color grade (tint, saturation, brightness, sky override). */
export function gradeForDimension(p, dim) {
  if (!dim) return p;
  const v = dim.visuals;
  const out = { ...p };
  for (const k of KEYS) {
    let c = mix(p[k], v.tint, v.tintStrength);
    c = adjust(c, { sat: v.saturation, light: v.brightness });
    out[k] = c;
  }
  if (v.sky) {
    out.skyTop = mix(out.skyTop, v.sky.top, 0.7);
    out.skyBottom = mix(out.skyBottom, v.sky.bottom, 0.6);
  }
  out.fog = mix(out.fog, v.fog, 0.6);
  if (v.light) out.light = v.light;
  return out;
}
/** Time-of-day grade, applied after the dimension. */
export function gradeForTime(p, time) {
  const out = { ...p };
  const grade = (tint, amount, light, sat = 1) => {
    for (const k of KEYS)
      if (k !== "accent" && k !== "light") out[k] = adjust(mix(p[k], tint, amount), { light, sat });
  };
  switch (time) {
    case "dawn":
      grade("#ff9e7a", 0.18, 0.95);
      out.skyTop = mix(p.skyTop, "#5a6bb0", 0.4);
      out.skyBottom = mix(p.skyBottom, "#ffc39a", 0.55);
      out.light = "#ffd2a8";
      break;
    case "dusk":
      grade("#7a4b8f", 0.25, 0.8);
      out.skyTop = mix(p.skyTop, "#2b2550", 0.55);
      out.skyBottom = mix(p.skyBottom, "#ff8a5c", 0.55);
      out.light = "#ffb27a";
      break;
    case "night":
      grade("#1b2a52", 0.45, 0.55, 0.8);
      out.skyTop = mix(p.skyTop, "#05070f", 0.75);
      out.skyBottom = mix(p.skyBottom, "#1a2140", 0.75);
      out.light = "#a9c3ff";
  }
  return out;
}
/** Atmospheric perspective: push a layer color toward the haze (sky/fog) by depth 0..1. */
export function haze(color, p, depth) {
  return mix(color, mix(p.skyBottom, p.fog, 0.5), depth);
}

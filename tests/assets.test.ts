import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ART, ART_STYLE, artUrl } from "../src/game/assets";

/** A WebP's canvas size and whether it has alpha (the VP8X header of an extended WebP). */
function webpInfo(file: string) {
  const b = readFileSync(file);
  const riff = b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP";
  const extended = b.toString("ascii", 12, 16) === "VP8X";
  return {
    riff,
    alpha: extended && (b[20] & 0x10) !== 0,
    width: extended ? 1 + b.readUIntLE(24, 3) : 0,
    height: extended ? 1 + b.readUIntLE(27, 3) : 0,
  };
}

describe("character art", () => {
  const ids = Object.keys(ART).sort();

  it("has all 20 characters, painted by default", () => {
    expect(ids).toHaveLength(20);
    expect(ART_STYLE).toBe("painted");
    for (const id of ids)
      expect(ART[id]).toMatchObject({ format: "image", res: 2, style: "painted" });
  });

  it("paints every character as a 2× WebP with alpha, in the same frame as its SVG", () => {
    for (const id of ids) {
      const { w, h } = ART[id];
      const info = webpInfo(`assets/gouache/${id}.webp`);
      expect(info, id).toEqual({ riff: true, alpha: true, width: w * 2, height: h * 2 });
    }
  });

  it("keeps the classic SVG for every character", () => {
    for (const id of ids) {
      expect(artUrl(id, "classic"), id).toMatch(/\.svg$/);
      expect(artUrl(id, "painted"), id).toMatch(/\.webp$/);
    }
  });
});

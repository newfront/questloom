import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DIMENSION_BY_ID } from "../src/core/data/dimensions";
import { PAINTED_SETS, paintedGrade, paintedSetFor } from "../src/game/render/painted";

/** A WebP's size and whether it has alpha: simple lossy (VP8), lossless (VP8L) or extended (VP8X). */
function webpInfo(file: string) {
  const b = readFileSync(file);
  if (b.toString("ascii", 0, 4) !== "RIFF" || b.toString("ascii", 8, 12) !== "WEBP")
    throw new Error(`${file}: not a WebP`);
  const kind = b.toString("ascii", 12, 16);
  if (kind === "VP8X")
    return {
      width: 1 + b.readUIntLE(24, 3),
      height: 1 + b.readUIntLE(27, 3),
      alpha: (b[20] & 0x10) !== 0,
    };
  if (kind === "VP8L") {
    const bits = b.readUInt32LE(21);
    return {
      width: (bits & 0x3fff) + 1,
      height: ((bits >> 14) & 0x3fff) + 1,
      alpha: ((bits >> 28) & 1) === 1,
    };
  }
  return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff, alpha: false };
}

// The stage's bands (src/game/render/backdrop.ts BANDS) on its 2560-wide lane.
const bandWidth = (sf: number) => Math.ceil(1280 + (2560 - 1280) * sf) + 4;
const SF = { far: 0.12, mid: 0.3, near: 0.62, ground: 1, fg: 1.35 };
/** Painted heights: band bottom line minus the layer's top on screen. */
const MAX_H = { far: 550, mid: 580, near: 540, ground: 720 - 514, fg: 110 };
const file = (id: string, layer: string) => `assets/backdrops/${id}/${layer}.webp`;

describe("painted backdrops", () => {
  const ids = Object.keys(PAINTED_SETS).sort();

  it("has the three Frostmarch scenes, each with every band", () => {
    expect(ids).toEqual([
      "frostmarch/settlement-dusk",
      "frostmarch/wilds-day",
      "frostmarch/wilds-night",
    ]);
    for (const id of ids)
      expect(Object.keys(PAINTED_SETS[id].layers).sort(), id).toEqual(
        expect.arrayContaining(["far", "fg", "ground", "mid", "near", "sky"]),
      );
    expect(PAINTED_SETS["frostmarch/wilds-night"].layers.aurora).toBeDefined();
  });

  it("sizes every layer to its band", () => {
    for (const id of ids) {
      for (const layer of ["sky", "aurora"]) {
        if (!PAINTED_SETS[id].layers[layer]) continue;
        expect(webpInfo(file(id, layer)), `${id} ${layer}`).toMatchObject({
          width: 1280,
          height: 720,
        });
      }
      for (const [layer, sf] of Object.entries(SF)) {
        const info = webpInfo(file(id, layer));
        expect(info.width, `${id} ${layer} width`).toBe(bandWidth(sf));
        expect(info.height, `${id} ${layer} height`).toBeLessThanOrEqual(MAX_H[layer]);
        expect(info.alpha, `${id} ${layer} alpha`).toBe(true);
      }
      // The ground runs from the horizon to the bottom of the stage.
      expect(webpInfo(file(id, "ground")).height, id).toBe(MAX_H.ground);
    }
  });

  it("picks the scene for a location and time, else the nearest", () => {
    const pick = (loc: string | undefined, time: string, world = "frostmarch") =>
      paintedSetFor(world, loc, time, "painted")?.id ?? null;
    expect(pick("wilds", "day")).toBe("frostmarch/wilds-day");
    expect(pick("wilds", "night")).toBe("frostmarch/wilds-night");
    expect(pick(undefined, "day")).toBe("frostmarch/wilds-day");
    // The nearest time: dawn is closest to day, dusk to night.
    expect(pick("wilds", "dawn")).toBe("frostmarch/wilds-day");
    expect(pick("wilds", "dusk")).toBe("frostmarch/wilds-night");
    // A location's own scene beats a better time elsewhere.
    expect(pick("settlement", "day")).toBe("frostmarch/settlement-dusk");
    // Outdoor locations borrow the wilds; caverns and lairs stay procedural.
    expect(pick("shore", "night")).toBe("frostmarch/wilds-night");
    expect(pick("cavern", "day")).toBeNull();
    expect(pick("lair", "night")).toBeNull();
    expect(pick("wilds", "day", "sunscour")).toBeNull();
    expect(paintedSetFor("frostmarch", "wilds", "day", "classic")).toBeNull();
  });

  it("grades a scene for another time of day and for its dimension", () => {
    const day = PAINTED_SETS["frostmarch/wilds-day"];
    const night = PAINTED_SETS["frostmarch/wilds-night"];
    const waking = DIMENSION_BY_ID["waking-world"].visuals;
    expect(paintedGrade(day, "day", waking)).toBeNull();
    // A darker painting by day stays as painted.
    expect(paintedGrade(night, "day", waking)).toBeNull();
    expect(paintedGrade(day, "night", waking)).toMatchObject({
      tints: [{ color: "#1b2a52", amount: 0.4 }],
      brightness: 0.6,
    });
    const dim = DIMENSION_BY_ID["the-dim"].visuals;
    const g = paintedGrade(day, "day", dim);
    expect(g.tints[0]).toEqual({ color: dim.tint, amount: dim.tintStrength });
    expect(g).toMatchObject({ saturation: dim.saturation, brightness: dim.brightness });
    expect(g.sky).toMatchObject(dim.sky);
  });
});

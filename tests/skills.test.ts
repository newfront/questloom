import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { SKILLS } from "../src/core/ai/skills";
import { buildBlueprint } from "../src/core/campaign/blueprint";
import { offlineStoryline } from "../src/core/campaign/offline";
import { STORYLINE_JSON_SCHEMA } from "../src/core/campaign/schema";
import { createSeed } from "../src/core/campaign/seed";
import { hasMajorIssues, normalizeStoryline } from "../src/core/campaign/validate";

// The skills/ folders are the single source of truth for every prompt Questloom sends. Their
// reference files are generated from code; regenerate with: UPDATE_SKILL_REFS=1 npx vitest run tests/skills.test.ts
const refs = fileURLToPath(new URL("../skills/campaign-weaver/references/", import.meta.url));
const EXAMPLE_SEED = "EMBER-OWL-4127";
const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

if (process.env.UPDATE_SKILL_REFS) {
  fs.mkdirSync(refs, { recursive: true });
  fs.writeFileSync(path.join(refs, "storyline-schema.json"), json(STORYLINE_JSON_SCHEMA));
  fs.writeFileSync(
    path.join(refs, "example-storyline.json"),
    json(offlineStoryline(buildBlueprint(createSeed(EXAMPLE_SEED)))),
  );
}

describe("skills", () => {
  it.each(Object.entries(SKILLS))("%s has Agent Skills frontmatter", (_, text) => {
    expect(text).toMatch(/^---\nname: [a-z-]+\ndescription: .{40,}\n---\n/);
  });

  it("the published storyline schema is the one the game sends", () => {
    const published = fs.readFileSync(path.join(refs, "storyline-schema.json"), "utf8");
    expect(published).toBe(json(STORYLINE_JSON_SCHEMA));
  });

  it("the example storyline passes the validator for its blueprint", () => {
    const example = JSON.parse(fs.readFileSync(path.join(refs, "example-storyline.json"), "utf8"));
    const bp = buildBlueprint(createSeed(EXAMPLE_SEED));
    const { issues } = normalizeStoryline(example, bp, offlineStoryline(bp));
    expect(hasMajorIssues(issues)).toBe(false);
    expect(example.scenes.map((s) => s.id)).toEqual(bp.scenes.map((s) => s.id));
  });
});

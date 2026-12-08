/**
 * A combat action: a class-kit button, species trait, monster attack or boss legendary action.
 * CombatEngine interprets `effects`; the index signature leaves room for engine-specific fields.
 */
export interface ActionDef {
  id: string;
  name: string;
  short?: string;
  icon?: string;
  description?: string;
  target?: string;
  uses?: number;
  tags?: string[];
  effects?: unknown[];
  [field: string]: unknown;
}

export const SKILLS = {
  Acrobatics: "DEX",
  "Animal Handling": "WIS",
  Arcana: "INT",
  Athletics: "STR",
  Deception: "CHA",
  History: "INT",
  Insight: "WIS",
  Intimidation: "CHA",
  Investigation: "INT",
  Medicine: "WIS",
  Nature: "INT",
  Perception: "WIS",
  Performance: "CHA",
  Persuasion: "CHA",
  Religion: "INT",
  "Sleight of Hand": "DEX",
  Stealth: "DEX",
  Survival: "WIS",
};
export const SKILL_NAMES = Object.keys(SKILLS);

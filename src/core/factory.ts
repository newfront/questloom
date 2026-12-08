import type { ActionDef } from "./rules/types";
import { BOSS_BY_ID } from "./data/bosses";
import { CLASS_BY_ID, heroMaxHp, SPECIES_BY_ID } from "./data/classes";
import { MONSTER_BY_ID } from "./data/monsters";
import { abilityMod, proficiencyBonus, proficiencyByCR } from "./rules/abilities";
import { makeCombatantBase, POTION_ID } from "./rules/combat";
import { rollDice } from "./rules/dice";
import { benchmarkFor, legendaryScale, scaleActions } from "./rules/scaling";

/**
 * Builds engine combatants from catalog data: heroes (class kit + species), SRD monsters,
 * and boss templates scaled to the party. Also applies dimension rules to a fight.
 */
const COMMON_HERO_ACTIONS = [
  {
    id: "dodge",
    name: "Defend",
    short: "Defend",
    icon: "🛡️",
    description:
      "Dodge: attacks against you have Disadvantage until your next turn, and you have Advantage on DEX saves.",
    target: "self",
    effects: [{ kind: "status", status: "dodging", rounds: 1, to: "self" }],
    tags: ["buff"],
  },
  {
    id: "help",
    name: "Help",
    short: "Help",
    icon: "🤝",
    description: "Help an ally: their next attack roll has Advantage.",
    target: "ally",
    effects: [{ kind: "status", status: "helped", rounds: 1 }],
    tags: ["buff"],
  },
  {
    id: POTION_ID,
    name: "Potion of Healing",
    short: "Potion",
    icon: "🧪",
    description:
      "Drink or give a Potion of Healing: 2d4 + 2 HP; revives a downed ally. Uses the party supply.",
    target: "ally",
    effects: [{ kind: "heal", dice: "2d4+2" }],
    tags: ["heal"],
  },
];
export function heroCombatant(hero, level) {
  const cls = CLASS_BY_ID[hero.classId];
  const species = SPECIES_BY_ID[hero.speciesId];
  if (!cls || !species) throw new Error(`Unknown class/species for ${hero.id}`);
  const main = cls.primary[0];
  const scores =
    level >= 4 && main
      ? { ...hero.scores, [main]: Math.min(20, hero.scores[main] + 2) }
      : hero.scores;
  const conMod = abilityMod(scores.CON);
  const maxHp = heroMaxHp(cls.hitDie, level, conMod, hero.speciesId === "dwarf" ? 1 : 0);
  const actions: ActionDef[] = [...cls.kit(level)];
  if (species.action) actions.push(species.action(level));
  actions.push(...COMMON_HERO_ACTIONS);
  return makeCombatantBase({
    id: `hero-${hero.id}`,
    name: hero.name.split(" ")[0],
    side: "heroes",
    kind: "hero",
    refId: hero.id,
    art: hero.art,
    level,
    ac: hero.ac,
    maxHp,
    abilities: scores,
    prof: proficiencyBonus(level),
    spellAbility: cls.spellAbility,
    saveProfs: cls.saves,
    resist: species.resist ?? [],
    actions,
    traits: { ...(cls.traits?.(level) ?? {}), ...(species.combatTraits ?? {}) },
    row: ["wizard", "warlock", "ranger", "bard", "sorcerer", "druid"].includes(cls.id)
      ? "back"
      : "front",
  });
}
export function monsterCombatant(m, uid) {
  return makeCombatantBase({
    id: `${m.id}-${uid}`,
    name: m.name,
    side: "enemies",
    kind: "monster",
    refId: m.id,
    art: m.art,
    tint: m.tint,
    level: Math.max(1, Math.round(m.cr)),
    ac: m.ac,
    maxHp: m.hp,
    abilities: m.scores,
    prof: proficiencyByCR(m.cr),
    saveProfs: m.saveProfs ?? [],
    resist: m.resist ?? [],
    vuln: m.vuln ?? [],
    immune: m.immune ?? [],
    conditionImmune: m.conditionImmune ?? [],
    actions: m.actions.map((a) => ({ ...a })),
    traits: { ...(m.traits ?? {}) },
    row: m.role === "artillery" || m.role === "controller" ? "back" : "front",
  });
}
/** Rewrites printed attack bonuses and save DCs to the benchmark for the target CR. */
function retarget(effects, attack, dc) {
  return effects.map((e) => {
    if (e.kind === "attack")
      return { ...e, bonus: attack, onHit: e.onHit ? retarget(e.onHit, attack, dc) : undefined };
    if (e.kind === "save")
      return {
        ...e,
        dc,
        onFail: e.onFail ? retarget(e.onFail, attack, dc) : undefined,
        onSuccess: e.onSuccess ? retarget(e.onSuccess, attack, dc) : undefined,
      };
    return e;
  });
}
const BOSS_DAMAGE_FACTOR = 0.8;
function legendaryUses(base, cr) {
  return Math.min(3, base + (cr >= 16 ? 2 : cr >= 8 ? 1 : 0));
}
export function bossCombatant(b, targetCR, uid, partySize = 4) {
  const perRound = legendaryUses(b.legendary.perRound, targetCR) * legendaryScale(partySize);
  const bench = benchmarkFor(targetCR);
  const scale = (list) =>
    scaleActions(list, b.refCR, targetCR, BOSS_DAMAGE_FACTOR).map((a) => ({
      ...a,
      effects: retarget(a.effects, bench.attack, bench.dc),
    }));
  const actions = scale(b.actions);
  const legendaryActions = scale(b.legendary.actions);
  const phases = b.phases.map((p) => ({
    ...p,
    addActions: p.addActions ? scale(p.addActions) : undefined,
    tempHp: p.tempHp ? Math.round((p.tempHp * bench.hp) / benchmarkFor(b.refCR).hp) : undefined,
  }));
  return makeCombatantBase({
    id: `${b.id}-${uid}`,
    name: b.name,
    side: "enemies",
    kind: "boss",
    refId: b.id,
    art: b.art,
    tint: b.tint,
    level: Math.max(1, Math.round(targetCR)),
    ac: bench.ac,
    maxHp: Math.round(bench.hp * 1),
    abilities: b.scores,
    prof: proficiencyByCR(targetCR),
    saveProfs: b.saveProfs,
    resist: b.resist ?? [],
    vuln: b.vuln ?? [],
    immune: b.immune ?? [],
    conditionImmune: b.conditionImmune ?? [],
    actions,
    legendary: { perRound, actions: legendaryActions, remaining: Math.round(perRound) },
    phases,
    row: "front",
    traits:
      b.id === "troll-warlord"
        ? {
            regeneration: {
              amount: Math.max(5, Math.round(bench.hp / 12)),
              stoppedBy: ["fire", "acid"],
            },
          }
        : {},
  });
}
export function summonFactory(targetCR) {
  return (monsterId, uid) => {
    const m = MONSTER_BY_ID[monsterId];
    if (m) return monsterCombatant(m, uid);
    const b = BOSS_BY_ID[monsterId];
    return b ? bossCombatant(b, Math.max(0.25, targetCR / 2), uid) : null;
  };
}
/** Applies a dimension's combat rules: start statuses, temp HP, resistances, riders, healing, potions. */
export function applyDimension(rng, dim, combatants, opts) {
  if (!dim) return opts;
  const out = { ...opts, riders: { ...(opts.riders ?? {}) } };
  for (const rule of dim.rules) {
    const e = rule.effect;
    if (!e) continue;
    switch (e.kind) {
      case "healing":
        out.healingMultiplier = (out.healingMultiplier ?? 1) * e.multiplier;
        break;
      case "damageRider":
        out.riders[e.side] = { damage: e.damage, type: e.type };
        break;
      case "resist":
        for (const c of combatants.filter((x) => x.side === e.side))
          c.resist = [...new Set([...c.resist, ...e.types])];
        break;
      case "startStatus":
        for (const c of combatants.filter((x) => x.side === e.side))
          c.statuses.push({ id: e.status, rounds: e.rounds + 1, sourceId: dim.id });
        break;
      case "tempHp":
        for (const c of combatants.filter((x) => x.side === e.side))
          c.tempHp = Math.max(c.tempHp, rollDice(rng, e.dice).total);
        break;
      case "potions":
        out.potions = Math.max(0, out.potions + e.delta);
    }
  }
  return out;
}

import { abilityMod } from "./abilities";
import { combineModes, rollD20, rollDice } from "./dice";
import { scaledSummonCount } from "./scaling";
import {
  acBonus,
  attackModifiers,
  CONSUMED_ON_ATTACK,
  CONSUMED_WHEN_ATTACKED,
  d20BonusDice,
  getStatus,
  hasStatus,
  isIncapacitated,
  saveModifiers,
} from "./statuses";

export const POTION_ID = "potion";
const PHYSICAL = ["bludgeoning", "piercing", "slashing"];
export class CombatEngine {
  rng;
  opts;
  round = 0;
  phase = "setup";
  first = "heroes";
  outcome;
  potions;
  combatants;
  plans = new Map();
  /**
   * d20s a player rolled at the table for the hero now acting (physical dice), used in order for
   * its attack rolls; any it runs short of are rolled digitally.
   */
  handRolls = new Map<string, number[]>();
  sideStep = 0;
  engaged = new Map();
  uid = 0;
  legendaryResist = new Map();
  regenRevives = new Map();
  intents = new Map();
  relentlessUsed = new Set();
  constructor(rng, combatants, opts) {
    this.rng = rng;
    this.opts = opts;
    this.combatants = combatants;
    this.potions = opts.potions;
    for (const c of combatants) this.prepare(c);
  }
  prepare(c) {
    for (const a of c.actions)
      if (a.uses !== undefined && c.uses[a.id] === undefined) c.uses[a.id] = a.uses;
    if (c.kind === "boss") this.legendaryResist.set(c.id, 2);
  }
  byId(id) {
    return this.combatants.find((c) => c.id === id);
  }
  side(side) {
    return this.combatants.filter((c) => c.side === side);
  }
  /** In the fight: not defeated (heroes who are downed still count until they fall). */
  standing(side) {
    return this.side(side).filter((c) => !c.defeated && !c.downed);
  }
  fallen(c) {
    return c.side === "heroes" && c.defeated;
  }
  canAct(c) {
    return !c.defeated && !c.downed && !isIncapacitated(c);
  }
  actableHeroes() {
    return this.side("heroes").filter((c) => this.canAct(c));
  }
  pendingHeroes() {
    if (this.phase !== "heroes") return [];
    return this.actableHeroes().filter((h) => !this.plans.has(h.id));
  }
  needsPlans() {
    return this.phase === "heroes" && this.pendingHeroes().length > 0;
  }
  choicesFor(actorId) {
    const c = this.byId(actorId);
    if (!c) return [];
    return c.actions.map((a) => {
      let usable = true;
      let reason;
      let usesLeft = a.uses !== undefined ? (c.uses[a.id] ?? 0) : undefined;
      if (a.id === "potion") {
        usesLeft = this.potions;
        if (this.potions <= 0) {
          usable = false;
          reason = "No potions left";
        }
      } else if (usesLeft !== undefined && usesLeft <= 0) {
        usable = false;
        reason = "No uses left this fight";
      }
      if (c.recharging[a.id]) {
        usable = false;
        reason = "Recharging";
      }
      if (
        usable &&
        this.validTargets(actorId, a.id).length === 0 &&
        !["self", "all-allies", "all-enemies"].includes(a.target)
      ) {
        usable = false;
        reason = "No valid target";
      }
      return {
        id: a.id,
        name: a.name,
        short: a.short ?? a.name,
        icon: a.icon ?? "⚔️",
        description: a.description,
        target: a.target,
        usesLeft,
        usable,
        reason,
        tags: a.tags ?? [],
        d20: this.attackRolls(actorId, a.id),
      };
    });
  }
  /** How many attack rolls an action makes: a player rolling their own dice rolls that many d20s. */
  attackRolls(actorId, actionId) {
    const actor = this.byId(actorId);
    const action = actor?.actions.find((a) => a.id === actionId);
    if (!action) return 0;
    const attacks = action.effects.filter((e) => e.kind === "attack").length;
    if (!attacks) return 0;
    const targets =
      action.target === "all-enemies" ? this.validTargets(actorId, actionId).length : 1;
    return attacks * (action.repeat ?? 1) * Math.max(1, targets);
  }
  validTargets(actorId, actionId) {
    const actor = this.byId(actorId);
    const action = actor?.actions.find((a) => a.id === actionId);
    if (!actor || !action) return [];
    const foes = actor.side === "heroes" ? "enemies" : "heroes";
    switch (action.target) {
      case "self":
        return [actor.id];
      case "ally":
      case "all-allies": {
        const allies = this.side(actor.side).filter((c) => !c.defeated);
        const healing = action.effects.some((e) => e.kind === "heal") || action.id === "potion";
        return allies.filter((c) => healing || !c.downed).map((c) => c.id);
      }
      default:
        return this.side(foes)
          .filter((c) => !c.defeated && !(c.side === "enemies" && c.downed))
          .map((c) => c.id);
    }
  }
  snapshot() {
    return {
      round: this.round,
      phase: this.phase,
      first: this.first,
      outcome: this.outcome,
      potions: this.potions,
      waitingFor: this.pendingHeroes().map((h) => h.id),
      intents: [...this.intents.values()].filter((i) => !this.byId(i.actorId)?.defeated),
      combatants: this.combatants.map((c) => ({
        id: c.id,
        name: c.name,
        side: c.side,
        kind: c.kind,
        art: c.art,
        tint: c.tint,
        hp: c.hp,
        maxHp: c.maxHp,
        tempHp: c.tempHp,
        ac: c.ac + acBonus(c),
        downed: c.downed,
        defeated: c.defeated,
        fallen: this.fallen(c),
        statuses: c.statuses.map((s) => ({ id: s.id, rounds: s.rounds })),
        row: c.row,
        planned: this.plans.has(c.id),
      })),
    };
  }
  start() {
    const ev = [];
    const sideInit = (side) => {
      const best = Math.max(...this.side(side).map((c) => abilityMod(c.abilities.DEX)));
      return (
        rollD20(this.rng, this.opts.surprised === side ? "disadvantage" : "normal").natural + best
      );
    };
    let h = sideInit("heroes");
    const e = sideInit("enemies");
    if (h === e) h += 1;
    this.first = h > e ? "heroes" : "enemies";
    ev.push({ t: "initiative", heroes: h, enemies: e, first: this.first });
    this.round = 1;
    ev.push({ t: "round", round: 1 });
    this.sideStep = 0;
    this.phase = this.first;
    this.beginSidePhase(this.phase, ev);
    return ev;
  }
  /** `naturals`: d20s the player rolled at the table for this action (see handRolls). */
  plan(actorId, actionId, targetId, naturals?: number[]) {
    if (this.phase !== "heroes") return { ok: false, error: "Not the heroes' turn" };
    const actor = this.byId(actorId);
    if (!actor || actor.side !== "heroes" || !this.canAct(actor))
      return { ok: false, error: "That hero cannot act" };
    const choice = this.choicesFor(actorId).find((c) => c.id === actionId);
    if (!choice) return { ok: false, error: "Unknown action" };
    if (!choice.usable) return { ok: false, error: choice.reason ?? "Unavailable" };
    const targets = this.validTargets(actorId, actionId);
    if (!["self", "all-allies", "all-enemies"].includes(choice.target)) {
      if (!targetId || !targets.includes(targetId)) targetId = targets[0];
      if (!targetId) return { ok: false, error: "No valid target" };
    }
    const hand = (naturals ?? [])
      .filter((n) => Number.isInteger(n) && n >= 1 && n <= 20)
      .slice(0, 8);
    this.plans.set(actorId, {
      actorId,
      actionId,
      targetId,
      naturals: hand.length ? hand : undefined,
    });
    return { ok: true };
  }
  unplan(actorId) {
    this.plans.delete(actorId);
  }
  /** Reasonable automatic choice for a hero (used for timeouts and unclaimed heroes). */
  autoPlan(actorId) {
    const actor = this.byId(actorId);
    if (!actor || !this.canAct(actor)) return null;
    const choices = this.choicesFor(actorId).filter((c) => c.usable);
    const allies = this.side("heroes").filter((c) => !c.defeated);
    const downed = allies.find((c) => c.downed);
    const hurt = allies.filter((c) => !c.downed).sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp)[0];
    const heal = choices.find((c) => c.tags.includes("heal") && c.id !== "potion");
    if (downed && (heal || this.potions > 0)) {
      const id = heal?.id ?? "potion";
      if (this.validTargets(actorId, id).includes(downed.id))
        return this.setPlan(actorId, id, downed.id);
    }
    if (
      hurt &&
      hurt.hp / hurt.maxHp < 0.3 &&
      heal &&
      this.validTargets(actorId, heal.id).includes(hurt.id)
    )
      return this.setPlan(actorId, heal.id, hurt.id);
    if (
      [...this.intents.values()].some((i) => i.telegraph && i.targetIds.includes(actorId)) &&
      actor.hp / actor.maxHp < 0.6 &&
      this.rng.chance(0.75) &&
      choices.some((c) => c.id === "dodge")
    )
      return this.setPlan(actorId, "dodge");
    const foes = this.standing("enemies").sort((a, b) => a.hp - b.hp);
    const boss = foes.find((f) => f.kind === "boss");
    const offensive = choices.filter(
      (c) => !c.tags.includes("heal") && c.id !== "potion" && c.id !== "dodge" && c.id !== "help",
    );
    const signature = offensive.filter(
      (c) => c.tags.includes("signature") && (c.usesLeft === undefined || c.usesLeft > 0),
    );
    const pick =
      signature.length > 0 && this.rng.chance(0.6)
        ? this.rng.pick(signature)
        : (offensive.find((c) => c.tags.includes("basic")) ?? offensive[0]);
    if (!pick) return null;
    const target = pick.tags.includes("debuff") && boss ? boss.id : foes[0]?.id;
    return this.setPlan(actorId, pick.id, target);
  }
  setPlan(actorId: string, actionId: string, targetId?: string) {
    return this.plan(actorId, actionId, targetId).ok ? this.plans.get(actorId) : null;
  }
  /**
   * Advance the fight. Returns the events produced. Returns [] when waiting for hero plans
   * or when the fight is over.
   */
  advance() {
    const ev = [];
    if (this.phase === "over" || this.phase === "setup") return ev;
    if (this.phase === "heroes") {
      if (this.needsPlans()) return ev;
      this.resolveHeroPhase(ev);
    } else this.resolveEnemyPhase(ev);
    if (this.checkEnd(ev)) return ev;
    this.endSidePhase(this.phase, ev);
    if (this.checkEnd(ev)) return ev;
    this.sideStep++;
    if (this.sideStep >= 2) {
      this.endRound(ev);
      if (this.checkEnd(ev)) return ev;
      this.round++;
      ev.push({ t: "round", round: this.round });
      this.sideStep = 0;
      this.phase = this.first;
    } else this.phase = this.first === "heroes" ? "enemies" : "heroes";
    this.beginSidePhase(this.phase, ev);
    if (this.checkEnd(ev)) return ev;
    return ev;
  }
  beginSidePhase(side, ev) {
    this.plans.clear();
    if (side === "heroes") this.planIntents();
    for (const c of this.side(side)) {
      if (c.defeated) continue;
      c.usedSneakThisTurn = false;
      for (const a of c.actions)
        if (a.recharge && c.recharging[a.id]) {
          if (this.rng.int(1, 6) >= a.recharge) {
            c.recharging[a.id] = false;
            ev.push({ t: "text", text: `${c.name}'s ${a.name} recharges.` });
          }
        }
      if (c.legendary) {
        // Fractional legendary actions (small parties) are rolled each round.
        const whole = Math.floor(c.legendary.perRound);
        const frac = c.legendary.perRound - whole;
        c.legendary.remaining = whole + (frac > 0 && this.rng.chance(frac) ? 1 : 0);
      }
      const regen = c.traits.regeneration;
      if (regen) {
        if (!c.tookDamageTypes.some((t) => regen.stoppedBy.includes(t))) {
          const revives = this.regenRevives.get(c.id) ?? 0;
          if (c.downed && revives < 2 && c.kind !== "boss") {
            this.regenRevives.set(c.id, revives + 1);
            c.downed = false;
            c.hp = Math.min(c.maxHp, regen.amount);
            ev.push({ t: "revived", targetId: c.id, hp: c.hp });
            ev.push({ t: "text", text: `${c.name} knits itself back together!` });
          } else if (!c.downed && c.hp < c.maxHp) {
            const before = c.hp;
            c.hp = Math.min(c.maxHp, c.hp + regen.amount);
            ev.push({ t: "regen", targetId: c.id, amount: c.hp - before });
          }
        }
        if (c.downed) {
          c.defeated = true;
          ev.push({ t: "defeated", targetId: c.id });
        }
        c.tookDamageTypes = [];
      }
      for (const s of c.statuses.slice())
        if ((s.id === "burning" || s.id === "moonbeam") && s.potency && !c.defeated && !c.downed) {
          const type = s.id === "burning" ? "fire" : "radiant";
          const dmg = rollDice(this.rng, s.potency).total;
          this.applyDamage(this.byId(s.sourceId ?? "") ?? c, c, dmg, type, false, ev);
        }
    }
  }
  /** Enemies commit to their next action now, so players can see it coming and react. */
  planIntents() {
    this.intents.clear();
    for (const enemy of this.side("enemies")) {
      if (enemy.defeated || enemy.downed) continue;
      const action = this.chooseEnemyAction(enemy, true);
      if (!action) continue;
      const targetId = this.chooseEnemyTarget(enemy, action);
      const aoe = ["enemies-2", "enemies-3", "all-enemies"].includes(action.target);
      const targetIds = aoe
        ? action.target === "all-enemies"
          ? this.side("heroes")
              .filter((h) => !h.defeated)
              .map((h) => h.id)
          : this.resolveTargets(enemy, action, targetId).map((t) => t.id)
        : targetId
          ? [targetId]
          : [];
      this.intents.set(enemy.id, {
        actorId: enemy.id,
        actionId: action.id,
        actionName: action.name,
        icon: action.icon ?? "⚔️",
        targetIds,
        telegraph: aoe || !!action.recharge,
      });
    }
  }
  endSidePhase(side, ev) {
    for (const c of this.side(side)) {
      if (c.defeated) continue;
      for (const s of c.statuses.slice())
        if (s.rounds > 0) {
          s.rounds--;
          if (s.rounds === 0) this.removeStatus(c, s.id, ev);
        }
      if (c.side === "heroes" && c.downed && !c.deathSaves.stable) {
        const nat = this.rng.int(1, 20);
        if (nat === 20) {
          c.downed = false;
          c.hp = 1;
          c.deathSaves = { successes: 0, failures: 0, stable: false };
          this.removeStatus(c, "unconscious", ev);
          ev.push({
            t: "deathSave",
            targetId: c.id,
            natural: nat,
            successes: 0,
            failures: 0,
            stable: false,
          });
          ev.push({ t: "revived", targetId: c.id, hp: 1 });
          continue;
        }
        if (nat >= 10) c.deathSaves.successes++;
        else c.deathSaves.failures += nat === 1 ? 2 : 1;
        if (c.deathSaves.successes >= 3) c.deathSaves.stable = true;
        ev.push({
          t: "deathSave",
          targetId: c.id,
          natural: nat,
          successes: c.deathSaves.successes,
          failures: c.deathSaves.failures,
          stable: c.deathSaves.stable,
        });
        if (c.deathSaves.failures >= 3) this.fall(c, ev);
      }
    }
  }
  endRound(_ev) {
    this.engaged.clear();
  }
  checkEnd(ev) {
    if (this.phase === "over") return true;
    const enemiesLeft = this.side("enemies").some((c) => !c.defeated);
    const heroesUp = this.side("heroes").some((c) => !c.defeated && !c.downed);
    if (!enemiesLeft || !heroesUp || this.round > (this.opts.maxRounds ?? 30)) {
      this.outcome = !enemiesLeft ? "victory" : "defeat";
      if (!heroesUp && !enemiesLeft) this.outcome = "victory";
      this.phase = "over";
      ev.push({ t: "end", outcome: this.outcome });
      return true;
    }
    return false;
  }
  resolveHeroPhase(ev) {
    const order = this.actableHeroes()
      .filter((h) => this.plans.has(h.id))
      .sort((a, b) => b.abilities.DEX - a.abilities.DEX || a.id.localeCompare(b.id));
    const bosses = this.side("enemies").filter((c) => c.legendary && !c.defeated);
    order.forEach((hero, i) => {
      if (this.phase === "over" || !this.canAct(hero)) return;
      const plan = this.plans.get(hero.id);
      if (plan.naturals) this.handRolls.set(hero.id, [...plan.naturals]);
      this.perform(hero, plan.actionId, plan.targetId, ev);
      this.handRolls.delete(hero.id);
      if (this.checkEnd(ev)) return;
      for (const boss of bosses) {
        const leg = boss.legendary;
        if (boss.defeated || boss.downed || leg.remaining <= 0 || isIncapacitated(boss)) continue;
        const turnsLeft = order.length - i;
        if (this.rng.chance(leg.remaining / turnsLeft)) {
          leg.remaining--;
          const action = this.rng.pick(leg.actions);
          this.perform(boss, action.id, undefined, ev, action, true);
          if (this.checkEnd(ev)) return;
        }
      }
    });
  }
  resolveEnemyPhase(ev) {
    const order = this.side("enemies")
      .filter((c) => this.canAct(c))
      .sort((a, b) => b.abilities.DEX - a.abilities.DEX || a.id.localeCompare(b.id));
    for (const enemy of order) {
      if (this.phase === "over" || !this.canAct(enemy)) continue;
      const intent = this.intents.get(enemy.id);
      let action = intent ? enemy.actions.find((a) => a.id === intent.actionId) : undefined;
      if (
        action &&
        ((action.uses !== undefined && (enemy.uses[action.id] ?? 0) <= 0) ||
          (enemy.recharging[action.id] && !intent?.telegraph))
      )
        action = undefined;
      action ??= this.chooseEnemyAction(enemy) ?? undefined;
      if (!action) continue;
      let target = intent && intent.actionId === action.id ? intent.targetIds[0] : undefined;
      const t = target ? this.byId(target) : undefined;
      if (!t || t.defeated) target = this.chooseEnemyTarget(enemy, action);
      if (
        intent?.telegraph &&
        intent.actionId === action.id &&
        action.target !== "all-enemies" &&
        intent.targetIds.length > 1
      )
        this.performAt(enemy, action, intent.targetIds, ev);
      else this.perform(enemy, action.id, target, ev, action);
      if (this.checkEnd(ev)) return;
    }
    this.intents.clear();
  }
  chooseEnemyAction(c, _planning = false) {
    const bloodied = c.hp <= c.maxHp / 2;
    const allyHurt = this.side(c.side).some((a) => !a.defeated && a.hp < a.maxHp * 0.5);
    const usable = c.actions.filter((a) => {
      if (a.uses !== undefined && (c.uses[a.id] ?? 0) <= 0) return false;
      if (c.recharging[a.id]) return false;
      const when = a.ai?.when ?? "always";
      if (when === "bloodied" && !bloodied) return false;
      if (when === "allyHurt" && !allyHurt) return false;
      if (when === "phase2" && c.phaseIndex < 1) return false;
      if (when === "opener" && this.round > 1) return false;
      return true;
    });
    if (usable.length === 0) return null;
    return this.rng.weighted(usable, (a) => (a.ai?.weight ?? 1) * (a.recharge ? 3 : 1));
  }
  chooseEnemyTarget(c, action) {
    const targets = this.validTargets(c.id, action.id)
      .map((id) => this.byId(id))
      .filter(Boolean);
    if (targets.length === 0) return undefined;
    if (action.target === "ally")
      return targets.sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp)[0].id;
    const standing = targets.filter((t) => !t.downed);
    const pool = standing.length > 0 ? standing : targets;
    return this.rng.weighted(pool, (t) => 1 + 2 * (1 - t.hp / t.maxHp) + (t.ac <= 14 ? 0.5 : 0)).id;
  }
  resolveTargets(actor, action, targetId) {
    const foes = actor.side === "heroes" ? "enemies" : "heroes";
    const liveFoes = this.side(foes).filter(
      (c) => !c.defeated && !(c.side === "enemies" && c.downed),
    );
    switch (action.target) {
      case "self":
        return [actor];
      case "all-allies":
        return this.side(actor.side).filter((c) => !c.defeated && !c.downed);
      case "all-enemies":
        return liveFoes;
      case "enemies-2":
      case "enemies-3": {
        const n = action.target === "enemies-2" ? 2 : 3;
        const primary = liveFoes.find((c) => c.id === targetId) ?? liveFoes[0];
        if (!primary) return [];
        return [
          primary,
          ...this.rng.shuffle(liveFoes.filter((c) => c !== primary)).slice(0, n - 1),
        ];
      }
      case "ally": {
        const t = this.byId(targetId ?? "") ?? actor;
        return t.defeated ? [] : [t];
      }
      default: {
        const t = this.byId(targetId ?? "");
        if (t && !t.defeated && !(t.side === "enemies" && t.downed)) return [t];
        const fallback = liveFoes.filter((c) => !c.downed)[0] ?? liveFoes[0];
        return fallback ? [fallback] : [];
      }
    }
  }
  perform(actor, actionId, targetId, ev, actionDef?, legendary = false) {
    const action = actionDef ?? actor.actions.find((a) => a.id === actionId);
    if (!action) return;
    if (action.id === "potion") {
      if (this.potions <= 0) return;
      this.potions--;
    } else if (action.uses !== undefined && !legendary) {
      if ((actor.uses[action.id] ?? 0) <= 0) return;
      actor.uses[action.id]--;
    }
    if (action.recharge) actor.recharging[action.id] = true;
    const targets = this.resolveTargets(actor, action, targetId);
    ev.push({
      t: "act",
      actorId: actor.id,
      actionId: action.id,
      actionName: action.name,
      targetIds: targets.map((t) => t.id),
      legendary,
    });
    if (action.effects.some((e) => e.kind === "status" && e.concentration))
      this.dropConcentration(actor, ev);
    if (action.id === "dodge") this.removeStatus(actor, "hidden", ev);
    const repeat = action.repeat ?? 1;
    for (const target of targets) {
      let current = target;
      for (let i = 0; i < repeat; i++) {
        if (
          current.defeated ||
          (current.side === "enemies" && current.downed && actor.side === "heroes")
        ) {
          const next = this.resolveTargets(actor, { ...action, target: "enemy" }, undefined)[0];
          if (!next || next.side === actor.side) break;
          current = next;
        }
        this.runEffects(actor, current, action.effects, ev, { action, crit: false });
        if (this.phase === "over") return;
      }
    }
  }
  /** Perform an area action against a pre-announced set of targets (telegraphed intents). */
  performAt(actor, action, targetIds, ev) {
    if (action.uses !== undefined) {
      if ((actor.uses[action.id] ?? 0) <= 0) return;
      actor.uses[action.id]--;
    }
    if (action.recharge) actor.recharging[action.id] = true;
    const targets = targetIds.map((id) => this.byId(id)).filter((t) => !!t && !t.defeated);
    ev.push({
      t: "act",
      actorId: actor.id,
      actionId: action.id,
      actionName: action.name,
      targetIds: targets.map((t) => t.id),
    });
    for (const target of targets) {
      this.runEffects(actor, target, action.effects, ev, { action, crit: false });
      if (this.phase === "over") return;
    }
  }
  runEffects(actor, target, effects, ev, ctx) {
    for (const e of effects) {
      if (target.defeated && e.kind !== "heal") return;
      switch (e.kind) {
        case "attack":
          this.doAttack(actor, target, e, ev, ctx.action);
          break;
        case "save":
          this.doSave(actor, target, e, ev, ctx.action);
          break;
        case "damage": {
          const amount = rollDice(this.rng, e.damage, { crit: ctx.crit }).total;
          this.applyDamage(actor, target, amount, e.type, ctx.crit, ev);
          break;
        }
        case "heal": {
          const mod = e.addMod ? abilityMod(actor.abilities[this.abilityFor(actor, e.addMod)]) : 0;
          const raw = Math.max(1, rollDice(this.rng, e.dice).total + mod);
          this.heal(target, Math.max(1, Math.round(raw * (this.opts.healingMultiplier ?? 1))), ev);
          break;
        }
        case "tempHp": {
          const mod = e.addMod ? abilityMod(actor.abilities[this.abilityFor(actor, e.addMod)]) : 0;
          const amount = Math.max(1, rollDice(this.rng, e.dice).total + mod);
          const who = target;
          if (amount > who.tempHp) {
            who.tempHp = amount;
            ev.push({ t: "temp", targetId: who.id, amount });
          }
          break;
        }
        case "status": {
          const who = e.to === "self" ? actor : target;
          this.addStatus(who, e.status, e.rounds, ev, {
            sourceId: actor.id,
            potency: e.potency,
            concentration: e.concentration,
          });
          break;
        }
        case "cleanse": {
          const who = e.to === "self" ? actor : target;
          for (const s of e.statuses) this.removeStatus(who, s, ev);
          break;
        }
        case "summon": {
          const count =
            actor.side === "enemies"
              ? scaledSummonCount(e.count, this.side("heroes").length)
              : e.count;
          for (let i = 0; i < count; i++) this.summon(e.monsterId, actor.side, ev);
        }
      }
    }
  }
  abilityFor(actor, a) {
    if (a === "spell") return actor.spellAbility ?? "WIS";
    if (a === "finesse") return actor.abilities.DEX >= actor.abilities.STR ? "DEX" : "STR";
    return a;
  }
  doAttack(actor, target, e, ev, action) {
    const ability = this.abilityFor(actor, e.ability);
    const mod = abilityMod(actor.abilities[ability]);
    let toHit = e.bonus !== undefined ? e.bonus : mod + actor.prof + (e.toHit ?? 0);
    if (hasStatus(actor, "sacredWeapon")) toHit += Math.max(1, abilityMod(actor.abilities.CHA));
    const tally = attackModifiers(actor, target, !!e.ranged);
    if (action.id === "reckless") tally.adv++;
    if (
      actor.traits.packTactics &&
      this.side(actor.side).some((a) => a !== actor && !a.defeated && !a.downed)
    )
      tally.adv++;
    const mode = combineModes(tally.adv, tally.dis);
    const d20 = this.d20(actor, mode);
    const bonusDice = d20BonusDice(actor).reduce((s, d) => s + rollDice(this.rng, d).total, 0);
    const total = d20.natural + toHit + bonusDice;
    const ac = target.ac + acBonus(target);
    const crit = d20.natural >= (actor.traits.critOn ?? 20);
    const fumble = d20.natural === 1;
    const hit = !fumble && (crit || total >= ac);
    ev.push({
      t: "roll",
      actorId: actor.id,
      targetId: target.id,
      label: `${action.name} vs AC ${ac}`,
      natural: d20.natural,
      rolls: d20.rolls,
      mode,
      total,
      vs: ac,
      hand: "hand" in d20 ? true : undefined,
      success: hit,
      crit: hit && crit,
      fumble,
    });
    for (const s of CONSUMED_ON_ATTACK) if (hasStatus(actor, s)) this.removeStatus(actor, s, ev);
    for (const s of CONSUMED_WHEN_ATTACKED)
      if (hasStatus(target, s)) this.removeStatus(target, s, ev);
    this.markEngaged(target, actor);
    if (!hit) return;
    const byType = new Map();
    const add = (t, n) => byType.set(t, (byType.get(t) ?? 0) + n);
    add(
      e.type,
      rollDice(this.rng, e.damage, { crit }).total +
        (e.addMod !== false && e.bonus === undefined ? mod : 0),
    );
    if (hasStatus(actor, "raging") && ability === "STR" && !e.ranged)
      add(e.type, actor.traits.rageDamage ?? 2);
    if (hasStatus(actor, "enraged")) add(e.type, 2);
    if (
      action.id === "reckless" &&
      actor.traits.frenzy &&
      hasStatus(actor, "raging") &&
      !actor.usedSneakThisTurn
    )
      add(e.type, rollDice(this.rng, `${actor.traits.rageDamage ?? 2}d6`, { crit }).total);
    if (
      actor.traits.sneakAttackDice &&
      !actor.usedSneakThisTurn &&
      (mode === "advantage" || this.isEngagedByOther(target, actor)) &&
      (ability === "DEX" || e.ranged)
    ) {
      actor.usedSneakThisTurn = true;
      add(e.type, rollDice(this.rng, `${actor.traits.sneakAttackDice}d6`, { crit }).total);
      ev.push({ t: "text", text: "Sneak Attack!" });
    }
    if (actor.traits.colossusSlayer && target.hp < target.maxHp && !actor.usedSneakThisTurn)
      add(e.type, rollDice(this.rng, "1d8", { crit }).total);
    const mark = getStatus(target, "marked");
    if (mark && mark.sourceId === actor.id)
      add("force", rollDice(this.rng, mark.potency ?? "1d6", { crit }).total);
    const hex = getStatus(target, "hexed");
    if (hex && hex.sourceId === actor.id)
      add("necrotic", rollDice(this.rng, hex.potency ?? "1d6", { crit }).total);
    for (const [type, amount] of byType) {
      this.applyDamage(actor, target, Math.max(1, amount), type, crit, ev);
      if (target.defeated) break;
    }
    const rider = this.opts.riders?.[actor.side];
    if (rider && !target.defeated)
      this.applyDamage(
        actor,
        target,
        rollDice(this.rng, rider.damage, { crit }).total,
        rider.type,
        crit,
        ev,
      );
    if (e.onHit && !target.defeated) this.runEffects(actor, target, e.onHit, ev, { action, crit });
  }
  doSave(actor, target, e, ev, action) {
    const dcAbility = e.dcFrom ? this.abilityFor(actor, e.dcFrom) : undefined;
    const dc = e.dc ?? 8 + actor.prof + (dcAbility ? abilityMod(actor.abilities[dcAbility]) : 0);
    const tally = saveModifiers(target, e.ability);
    const mode = combineModes(tally.adv, tally.dis);
    const d20 = this.d20(target, mode);
    const prof = target.saveProfs.includes(e.ability) ? target.prof : 0;
    const bonusDice = d20BonusDice(target).reduce((s, d) => s + rollDice(this.rng, d).total, 0);
    const total = d20.natural + abilityMod(target.abilities[e.ability]) + prof + bonusDice;
    let success = !tally.autoFail && total >= dc;
    ev.push({
      t: "roll",
      actorId: target.id,
      targetId: target.id,
      label: `${e.ability} save vs DC ${dc} (${action.name})`,
      natural: d20.natural,
      rolls: d20.rolls,
      mode,
      total,
      vs: dc,
      success,
    });
    if (hasStatus(target, "inspired")) this.removeStatus(target, "inspired", ev);
    const lr = this.legendaryResist.get(target.id) ?? 0;
    if (!success && lr > 0 && e.onFail?.some((x) => x.kind === "status")) {
      this.legendaryResist.set(target.id, lr - 1);
      success = true;
      ev.push({ t: "text", text: `${target.name} shrugs it off (Legendary Resistance).` });
    }
    if (e.damage && e.type) {
      const rolled = rollDice(this.rng, e.damage).total;
      const amount = success ? (e.half ? Math.floor(rolled / 2) : 0) : rolled;
      if (amount > 0) this.applyDamage(actor, target, amount, e.type, false, ev);
    }
    if (!target.defeated) {
      if (!success && e.onFail)
        this.runEffects(actor, target, e.onFail, ev, { action, crit: false });
      if (success && e.onSuccess)
        this.runEffects(actor, target, e.onSuccess, ev, { action, crit: false });
    }
  }
  /**
   * d20 with the Halfling "Luck" trait: a natural 1 is rerolled once. A d20 rolled at the table
   * (handRolls) is the first die; advantage and disadvantage are only known now, so their second
   * die is rolled here.
   */
  d20(c, mode) {
    const first = this.handRolls.get(c.id)?.shift();
    if (first !== undefined) {
      if (mode === "normal") return { natural: first, rolls: [first], mode, hand: true };
      const second = this.rng.int(1, 20);
      const natural = mode === "advantage" ? Math.max(first, second) : Math.min(first, second);
      return { natural, rolls: [first, second], mode, hand: true };
    }
    const r = rollD20(this.rng, mode);
    if (c.traits.lucky && r.natural === 1) {
      const again = rollD20(this.rng, mode);
      return { ...again, rolls: [...r.rolls, ...again.rolls] };
    }
    return r;
  }
  markEngaged(target, attacker) {
    let set = this.engaged.get(target.id);
    if (!set) this.engaged.set(target.id, (set = new Set()));
    set.add(attacker.id);
  }
  isEngagedByOther(target, attacker) {
    const set = this.engaged.get(target.id);
    if (!set) return false;
    for (const id of set)
      if (id !== attacker.id && this.byId(id)?.side === attacker.side) return true;
    return false;
  }
  applyDamage(source, target, raw, type, crit, ev) {
    if (target.defeated) return;
    let amount = raw;
    let note;
    const resistant =
      target.resist.includes(type) || (hasStatus(target, "raging") && PHYSICAL.includes(type));
    if (target.immune.includes(type)) {
      amount = 0;
      note = "immune";
    } else if (resistant && target.vuln.includes(type)) {
    } else if (resistant) {
      amount = Math.floor(amount / 2);
      note = "resisted";
    } else if (target.vuln.includes(type)) {
      amount *= 2;
      note = "vulnerable";
    }
    target.tookDamageTypes.push(type);
    if (target.downed && target.side === "heroes") {
      if (amount > 0) {
        target.deathSaves.failures += crit ? 2 : 1;
        target.deathSaves.stable = false;
        ev.push({
          t: "damage",
          targetId: target.id,
          amount,
          type,
          crit,
          note,
          hp: 0,
          maxHp: target.maxHp,
          tempHp: 0,
        });
        if (target.deathSaves.failures >= 3) this.fall(target, ev);
      }
      return;
    }
    const absorbed = Math.min(target.tempHp, amount);
    target.tempHp -= absorbed;
    const dealt = amount - absorbed;
    const before = target.hp;
    target.hp = Math.max(0, target.hp - dealt);
    ev.push({
      t: "damage",
      targetId: target.id,
      amount,
      type,
      crit,
      note,
      hp: target.hp,
      maxHp: target.maxHp,
      tempHp: target.tempHp,
    });
    if (amount > 0 && target.statuses.length + this.concentrationCount(target) > 0)
      this.concentrationCheck(target, amount, ev);
    if (
      target.hp === 0 &&
      before > 0 &&
      target.traits.relentless &&
      !this.relentlessUsed.has(target.id)
    ) {
      this.relentlessUsed.add(target.id);
      target.hp = 1;
      ev.push({ t: "text", text: `${target.name} refuses to fall! (Relentless Endurance)` });
    }
    if (target.hp === 0 && before > 0) {
      if (target.side === "heroes") {
        target.downed = true;
        target.deathSaves = { successes: 0, failures: 0, stable: false };
        this.dropConcentration(target, ev);
        this.addStatus(target, "unconscious", -1, ev, {});
        ev.push({ t: "downed", targetId: target.id });
      } else if (
        target.kind !== "boss" &&
        target.traits.regeneration &&
        (this.regenRevives.get(target.id) ?? 0) < 2 &&
        !target.tookDamageTypes.some((t) => target.traits.regeneration.stoppedBy.includes(t))
      ) {
        target.downed = true;
        ev.push({ t: "downed", targetId: target.id });
        ev.push({
          t: "text",
          text: `${target.name} collapses... but its wounds are already closing. Fire or acid will finish it.`,
        });
      } else {
        target.defeated = true;
        target.downed = false;
        this.dropConcentration(target, ev);
        ev.push({ t: "defeated", targetId: target.id });
        if (source.traits.darkBlessing && source.side !== target.side) {
          const amount = Math.max(1, abilityMod(source.abilities.CHA) + source.level);
          if (amount > source.tempHp) {
            source.tempHp = amount;
            ev.push({ t: "temp", targetId: source.id, amount });
          }
        }
      }
    } else if (
      target.downed &&
      target.side === "enemies" &&
      target.traits.regeneration &&
      target.tookDamageTypes.some((t) => target.traits.regeneration.stoppedBy.includes(t))
    ) {
      target.defeated = true;
      ev.push({ t: "defeated", targetId: target.id });
    }
    if (!target.defeated && target.kind === "boss") this.checkPhase(target, ev);
  }
  concentrationCount(c) {
    return this.combatants.reduce(
      (n, o) => n + o.statuses.filter((s) => s.concentration && s.sourceId === c.id).length,
      0,
    );
  }
  concentrationCheck(c, damage, ev) {
    if (this.concentrationCount(c) === 0) return;
    const dc = Math.min(30, Math.max(10, Math.floor(damage / 2)));
    if (
      rollD20(this.rng).natural +
        abilityMod(c.abilities.CON) +
        (c.saveProfs.includes("CON") ? c.prof : 0) <
      dc
    ) {
      ev.push({ t: "text", text: `${c.name} loses concentration!` });
      this.dropConcentration(c, ev);
    }
  }
  dropConcentration(c, ev) {
    for (const other of this.combatants)
      for (const s of other.statuses.slice())
        if (s.concentration && s.sourceId === c.id) this.removeStatus(other, s.id, ev);
  }
  heal(target, amount, ev) {
    if (target.defeated) return;
    if (target.downed) {
      target.downed = false;
      target.deathSaves = { successes: 0, failures: 0, stable: false };
      target.hp = Math.min(target.maxHp, amount);
      this.removeStatus(target, "unconscious", ev);
      ev.push({ t: "revived", targetId: target.id, hp: target.hp });
      return;
    }
    const before = target.hp;
    target.hp = Math.min(target.maxHp, target.hp + amount);
    ev.push({
      t: "heal",
      targetId: target.id,
      amount: target.hp - before,
      hp: target.hp,
      maxHp: target.maxHp,
    });
  }
  fall(c, ev) {
    c.defeated = true;
    c.downed = false;
    ev.push({ t: "defeated", targetId: c.id });
    ev.push({
      t: "text",
      text: `${c.name} has fallen. They will need time to recover after the fight.`,
    });
  }
  addStatus(c, id, rounds, ev, o) {
    if (c.conditionImmune.includes(id)) {
      ev.push({ t: "text", text: `${c.name} is immune to being ${id}.` });
      return;
    }
    const own = this.phase === c.side;
    const duration = rounds > 0 && own ? rounds + 1 : rounds;
    const existing = getStatus(c, id);
    if (existing) {
      existing.rounds =
        existing.rounds < 0 || duration < 0 ? -1 : Math.max(existing.rounds, duration);
      existing.sourceId = o.sourceId ?? existing.sourceId;
      existing.potency = o.potency ?? existing.potency;
      existing.concentration = o.concentration ?? existing.concentration;
      return;
    }
    c.statuses.push({
      id,
      rounds: duration,
      sourceId: o.sourceId,
      potency: o.potency,
      concentration: o.concentration,
    });
    ev.push({ t: "status", targetId: c.id, status: id, on: true });
  }
  removeStatus(c, id, ev) {
    const i = c.statuses.findIndex((s) => s.id === id);
    if (i < 0) return;
    c.statuses.splice(i, 1);
    ev.push({ t: "status", targetId: c.id, status: id, on: false });
  }
  checkPhase(boss, ev) {
    const phases = boss.phases ?? [];
    const frac = boss.hp / boss.maxHp;
    while (boss.phaseIndex + 1 < phases.length + 1) {
      const next = phases[boss.phaseIndex];
      if (!next || frac > next.atHp) break;
      boss.phaseIndex++;
      ev.push({ t: "phase", actorId: boss.id, name: next.name, taunt: next.taunt });
      if (next.addActions) {
        for (const a of next.addActions)
          if (!boss.actions.some((x) => x.id === a.id)) {
            boss.actions.push(a);
            if (a.uses !== undefined) boss.uses[a.id] = a.uses;
          }
      }
      if (next.statuses)
        for (const s of next.statuses)
          this.addStatus(boss, s.id, s.rounds, ev, { sourceId: boss.id });
      if (next.tempHp) {
        boss.tempHp = Math.max(boss.tempHp, next.tempHp);
        ev.push({ t: "temp", targetId: boss.id, amount: next.tempHp });
      }
      if (next.summon) {
        const count = scaledSummonCount(next.summon.count, this.side("heroes").length);
        for (let i = 0; i < count; i++) this.summon(next.summon.monsterId, boss.side, ev);
      }
    }
  }
  summon(monsterId, side, ev) {
    if (!this.opts.summon) return;
    if (this.side(side).filter((c) => !c.defeated).length >= 8) return;
    const c = this.opts.summon(monsterId, `s${++this.uid}`);
    if (!c) return;
    c.side = side;
    this.prepare(c);
    this.combatants.push(c);
    ev.push({ t: "summon", combatant: c });
  }
}
export function makeCombatantBase(partial) {
  return {
    hp: partial.maxHp,
    tempHp: 0,
    saveProfs: [],
    resist: [],
    vuln: [],
    immune: [],
    conditionImmune: [],
    uses: {},
    recharging: {},
    statuses: [],
    downed: false,
    defeated: false,
    deathSaves: { successes: 0, failures: 0, stable: false },
    traits: {},
    phaseIndex: 0,
    tookDamageTypes: [],
    row: "front",
    ...partial,
  };
}

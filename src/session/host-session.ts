import { interpretAction, weaveStory } from "../core/ai/weaver";
import { buildBlueprint } from "../core/campaign/blueprint";
import { offlineStoryline } from "../core/campaign/offline";
import {
  createSeed,
  fromShareString,
  rerollSlot,
  rerollUnlocked,
  setSlot,
  toggleLock,
} from "../core/campaign/seed";
import { BOSS_BY_ID } from "../core/data/bosses";
import { DIMENSION_BY_ID } from "../core/data/dimensions";
import { HERO_BY_ID } from "../core/data/heroes";
import { MONSTER_BY_ID } from "../core/data/monsters";
import { TWIST_BY_ID } from "../core/data/story";
import {
  applyDimension,
  bossCombatant,
  heroCombatant,
  monsterCombatant,
  summonFactory,
} from "../core/factory";
import { createRng, freshSeed, makeTableCode } from "../core/rng";
import { abilityMod, proficiencyBonus } from "../core/rules/abilities";
import { CombatEngine } from "../core/rules/combat";
import { combineModes, rollD20 } from "../core/rules/dice";
import { SKILLS } from "../core/rules/types";
import type { LlmProvider } from "../core/ai/types";
import type { CampaignSeed } from "../core/campaign/seed";
import type { Phase } from "../net/protocol";

export class HostSession {
  tableCode;
  seed;
  phase: Phase = "lobby";
  bp;
  story;
  weave;
  sceneIndex = 0;
  sceneStage = "open";
  doom = 0;
  potions = 0;
  heroHp = {};
  heroMax = {};
  found = new Set();
  votes = new Map();
  custom = [];
  lastCheck;
  /** A check waiting for a d20 rolled at the table (see askRoll); votes are closed meanwhile. */
  pendingRoll:
    { optionId: string; heroId: string; skill: string; dc: number; mode: string } | undefined;
  lastFight;
  engine;
  surprise;
  outcome;
  fights = 0;
  log = [];
  /** Bumped on every change; views use it to skip redundant renders. */
  version = 0;
  rng;
  listeners = new Set<() => void>();
  weaveAbort;
  constructor(opts: { seed?: CampaignSeed; tableCode?: string; rngSeed?: string } = {}) {
    this.seed = opts.seed ?? createSeed();
    this.tableCode = opts.tableCode ?? makeTableCode(createRng(freshSeed()));
    this.rng = createRng(opts.rngSeed ?? `${this.seed.code}|play|${freshSeed()}`);
  }
  onChange(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  emit() {
    this.version++;
    for (const fn of this.listeners) fn();
  }
  say(kind, text) {
    if (!text) return;
    this.log.push({ kind, text });
    if (this.log.length > 200) this.log.splice(0, this.log.length - 200);
  }
  editable() {
    return this.phase === "lobby";
  }
  newSeed(code?: string) {
    if (!this.editable()) return;
    this.seed = createSeed(code, { level: this.seed.level, heroIds: this.seed.heroIds });
    this.emit();
  }
  reroll(slot) {
    if (!this.editable()) return;
    this.seed = rerollSlot(this.seed, slot);
    this.emit();
  }
  rerollAll() {
    if (!this.editable()) return;
    this.seed = rerollUnlocked(this.seed);
    this.emit();
  }
  toggleLock(slot) {
    if (!this.editable()) return;
    this.seed = toggleLock(this.seed, slot);
    this.emit();
  }
  choose(slot, id) {
    if (!this.editable()) return;
    this.seed = setSlot(this.seed, slot, id);
    this.emit();
  }
  toggleHero(id) {
    if (!this.editable() || !HERO_BY_ID[id]) return;
    const has = this.seed.heroIds.includes(id);
    if (has && this.seed.heroIds.length <= 2) return;
    if (!has && this.seed.heroIds.length >= 5) return;
    const heroIds = has ? this.seed.heroIds.filter((h) => h !== id) : [...this.seed.heroIds, id];
    this.seed = { ...this.seed, heroIds };
    this.emit();
  }
  setLevel(level) {
    if (!this.editable()) return;
    this.seed = { ...this.seed, level: Math.max(1, Math.min(5, Math.round(level))) };
    this.emit();
  }
  loadShare(share) {
    if (!this.editable()) return false;
    const s = fromShareString(share);
    if (!s) return false;
    this.seed = { ...s, level: Math.max(1, Math.min(5, s.level)) };
    this.emit();
    return true;
  }
  async weaveCampaign(
    llm: LlmProvider | null,
    skill: string,
    opts: { tier?: string; onProgress?: (stage: string, chars?: number) => void } = {},
  ) {
    if (this.phase !== "lobby") return;
    this.phase = "weaving";
    this.bp = buildBlueprint(this.seed);
    this.weaveAbort = new AbortController();
    this.emit();
    try {
      const res = await weaveStory(this.bp, llm, {
        skill,
        tier: opts.tier,
        signal: this.weaveAbort.signal,
        onProgress: opts.onProgress,
      });
      if (this.phase !== "weaving") return;
      this.weave = res;
      this.useStory(res.story);
    } catch {
      if (this.phase !== "weaving") return;
      this.phase = "lobby";
      this.bp = undefined;
      this.emit();
    }
  }
  /** Stops waiting for the LLM and plays the offline storyline for the same blueprint. */
  playOffline() {
    if (this.phase !== "weaving" || !this.bp) return;
    const bp = this.bp;
    this.weaveAbort?.abort();
    const story = offlineStoryline(bp);
    this.weave = {
      story,
      source: "offline",
      issues: [],
      attempts: 0,
      ms: 0,
      error: "Skipped: played offline",
    };
    this.useStory(story, bp);
  }
  cancelWeave() {
    this.weaveAbort?.abort();
  }
  /** Starts the campaign with a finished storyline (also used by tests and "play offline"). */
  useStory(story, bp = this.bp ?? buildBlueprint(this.seed)) {
    this.bp = bp;
    this.story = story;
    const potionDelta = (DIMENSION_BY_ID[bp.dimensionId]?.rules ?? []).reduce(
      (s, r) => s + (r.effect?.kind === "potions" ? r.effect.delta : 0),
      0,
    );
    this.potions = Math.max(0, bp.potions + potionDelta);
    this.doom = bp.doom.start;
    this.sceneIndex = 0;
    this.sceneStage = "open";
    this.found.clear();
    this.votes.clear();
    this.custom = [];
    this.fights = 0;
    this.outcome = undefined;
    this.lastCheck = undefined;
    this.pendingRoll = undefined;
    this.lastFight = undefined;
    this.engine = undefined;
    this.heroHp = {};
    this.heroMax = {};
    for (const id of bp.heroIds) {
      const c = heroCombatant(HERO_BY_ID[id], bp.level);
      this.heroMax[id] = c.maxHp;
      this.heroHp[id] = c.maxHp;
    }
    this.log = [];
    this.say("story", story.hook);
    this.phase = "briefing";
    this.emit();
  }
  /** Back to the designer (keeps the selections so the group can tweak and re-weave). */
  backToDesigner() {
    this.cancelWeave();
    this.phase = "lobby";
    this.bp = undefined;
    this.story = undefined;
    this.engine = undefined;
    this.emit();
  }
  begin() {
    if (this.phase !== "briefing") return;
    this.enterScene(0);
  }
  enterScene(i) {
    this.sceneIndex = i;
    this.sceneStage = "open";
    this.votes.clear();
    this.custom = [];
    this.lastCheck = undefined;
    this.pendingRoll = undefined;
    this.lastFight = undefined;
    this.phase = "scene";
    const { bp, text } = this.scene();
    if (bp.kind === "boss") this.shortRest();
    this.say("story", text.readAloud);
    this.emit();
  }
  /** Short rest: everyone gets back up and recovers half of their missing HP. Returns HP gained. */
  shortRest() {
    const healed = {};
    for (const id of this.bp.heroIds) {
      const max = this.heroMax[id];
      const before = Math.max(1, this.heroHp[id] ?? max);
      const after = Math.min(max, before + Math.ceil((max - before) / 2));
      healed[id] = after - (this.heroHp[id] ?? 0);
      this.heroHp[id] = after;
    }
    return healed;
  }
  scene() {
    const bp = this.bp.scenes[this.sceneIndex];
    return {
      bp,
      text: this.story.scenes.find((s) => s.id === bp.id) ?? this.story.scenes[this.sceneIndex],
    };
  }
  isFightScene() {
    const k = this.bp?.scenes[this.sceneIndex]?.kind;
    return k === "combat" || k === "boss";
  }
  party() {
    return (this.bp?.heroIds ?? this.seed.heroIds).map((id) => HERO_BY_ID[id]).filter(Boolean);
  }
  options() {
    if (this.phase !== "scene" || this.isFightScene()) return [];
    const { text } = this.scene();
    return [...text.approaches.map((a) => ({ ...a })), ...this.custom];
  }
  vote(voter, optionId) {
    if (this.phase !== "scene" || this.sceneStage !== "open" || this.pendingRoll) return;
    if (!this.options().some((o) => o.id === optionId)) return;
    if (this.votes.get(voter) === optionId) return;
    this.votes.set(voter, optionId);
    this.emit();
  }
  clearVote(voter) {
    if (this.votes.delete(voter)) this.emit();
  }
  tally() {
    const out = {};
    for (const id of this.votes.values()) out[id] = (out[id] ?? 0) + 1;
    return out;
  }
  /** Most-voted option (ties go to the earlier option); undefined with no votes. */
  leading() {
    const t = this.tally();
    let best;
    for (const o of this.options())
      if ((t[o.id] ?? 0) > 0 && (!best || (t[o.id] ?? 0) > (t[best.id] ?? 0))) best = o;
    return best;
  }
  checkModifier(hero, skill) {
    const level = this.bp?.level ?? this.seed.level;
    return (
      abilityMod(hero.scores[SKILLS[skill]]) +
      (hero.skills.includes(skill) ? proficiencyBonus(level) : 0)
    );
  }
  bestHeroFor(skill) {
    const party = this.party();
    return party.reduce(
      (best, h) => (this.checkModifier(h, skill) > this.checkModifier(best, skill) ? h : best),
      party[0],
    );
  }
  /** Predicts the roll for an option (shown before the vote is resolved). */
  preview(o) {
    const hero = (o.heroId && HERO_BY_ID[o.heroId]) || this.bestHeroFor(o.skill);
    const helper = this.party().find((h) => h.id !== hero.id && h.skills.includes(o.skill));
    let adv = helper ? 1 : 0;
    let dis = 0;
    for (const rule of DIMENSION_BY_ID[this.bp?.dimensionId ?? ""]?.rules ?? []) {
      const e = rule.effect;
      if (e?.kind === "checkMode" && e.skills.includes(o.skill)) {
        if (e.mode === "advantage") adv++;
        else if (e.mode === "disadvantage") dis++;
      }
    }
    return {
      hero,
      helper,
      modifier: this.checkModifier(hero, o.skill),
      mode: combineModes(adv, dis),
    };
  }
  /** The option a roll would resolve: the one given, else the vote leader, else the first. */
  chosenOption(optionId?: string) {
    const opts = this.options();
    return opts.find((x) => x.id === optionId) ?? this.leading() ?? opts[0];
  }
  /**
   * Holds the chosen option's check for a d20 rolled at the table (physical dice): the player of
   * the hero who rolls types it in, and resolve(optionId, natural) finishes the check.
   */
  askRoll(optionId?: string) {
    if (this.phase !== "scene" || this.sceneStage !== "open" || this.isFightScene()) return null;
    const o = this.chosenOption(optionId);
    if (!o) return null;
    const p = this.preview(o);
    this.pendingRoll = {
      optionId: o.id,
      heroId: p.hero.id,
      skill: o.skill,
      dc: o.dc,
      mode: p.mode,
    };
    this.emit();
    return this.pendingRoll;
  }
  cancelRoll() {
    if (!this.pendingRoll) return;
    this.pendingRoll = undefined;
    this.emit();
  }
  /**
   * Resolves the chosen option (default: the vote leader, else the first option). `natural` is a
   * d20 rolled at the table: the die kept (the higher with advantage, the lower with disadvantage).
   */
  resolve(optionId?: string, natural?: number) {
    if (this.phase !== "scene" || this.sceneStage !== "open" || this.isFightScene()) return null;
    const o = this.chosenOption(optionId ?? this.pendingRoll?.optionId);
    if (!o) return null;
    this.pendingRoll = undefined;
    const { bp: scene } = this.scene();
    const p = this.preview(o);
    const hand = Number.isInteger(natural) && natural >= 1 && natural <= 20;
    const roll = hand ? { natural, rolls: [natural], mode: p.mode } : rollD20(this.rng, p.mode);
    const total = roll.natural + p.modifier;
    const success = total >= o.dc;
    const perFailure = (DIMENSION_BY_ID[this.bp.dimensionId]?.rules ?? []).reduce(
      (m, r) => (r.effect?.kind === "doom" ? Math.max(m, r.effect.perFailure) : m),
      1,
    );
    const doomDelta = success ? 0 : perFailure;
    const clueIds = success ? scene.clueIds.filter((id) => !this.found.has(id)) : [];
    for (const id of clueIds) this.found.add(id);
    this.addDoom(doomDelta);
    this.lastCheck = {
      sceneId: scene.id,
      optionId: o.id,
      label: o.label,
      heroId: p.hero.id,
      helperId: p.helper?.id,
      skill: o.skill,
      dc: o.dc,
      mode: p.mode,
      rolls: roll.rolls,
      natural: roll.natural,
      hand: hand || undefined,
      modifier: p.modifier,
      total,
      success,
      text: success ? o.success : o.failure,
      doomDelta,
      clueIds,
    };
    this.say(
      "check",
      `${p.hero.name.split(" ")[0]} — ${o.skill} ${total} vs DC ${o.dc}: ${success ? "success" : "failure"}. ${this.lastCheck.text}`,
    );
    this.sceneStage = "result";
    this.emit();
    return this.lastCheck;
  }
  /** Turns a player's free-text idea into a vote option via the LLM (table-narrator skill). */
  async proposeAction(llm, skill, heroId, action) {
    if (this.phase !== "scene" || this.sceneStage !== "open" || this.isFightScene())
      return { ok: false, reason: "Not now." };
    const hero = HERO_BY_ID[heroId];
    if (!hero) return { ok: false, reason: "Pick a hero first." };
    if (!llm) return { ok: false, reason: "Free-form actions need the storyteller (Claude)." };
    if (this.custom.length >= 3)
      return { ok: false, reason: "Three ideas are already on the table." };
    const { bp: scene, text } = this.scene();
    const r = await interpretAction(llm, skill, {
      action,
      hero: { name: hero.name, class: hero.classId, skills: hero.skills },
      scene: {
        title: text.title,
        objective: text.objective,
        location: scene.locationName,
        kind: scene.kind,
      },
    });
    if (!r) return { ok: false, reason: "The storyteller could not read that. Try rephrasing." };
    if (!r.allowed || !r.skill || !r.dc)
      return { ok: false, reason: r.reason ?? "That is not possible here." };
    if (this.phase !== "scene" || this.sceneStage !== "open")
      return { ok: false, reason: "The moment passed." };
    const option = {
      id: `x${this.custom.length + 1}`,
      label: r.label ?? action.slice(0, 60),
      skill: r.skill,
      dc: r.dc,
      success: r.success ?? "It works.",
      failure: r.failure ?? "It goes wrong.",
      heroId,
      custom: true,
    };
    this.custom.push(option);
    this.emit();
    return { ok: true, option };
  }
  addDoom(n) {
    if (!this.bp || n <= 0) return;
    const before = this.doom;
    this.doom = Math.min(this.bp.doom.max, this.doom + n);
    if (before < 3 && this.doom >= 3)
      this.say("doom", "The villain's forces grow: one more enemy will guard the lair.");
    if (before < this.bp.doom.max && this.doom >= this.bp.doom.max)
      this.say("doom", "The doom clock is full: the villain is ready for you.");
  }
  /** Next scene (or the epilogue after the last). */
  next() {
    if (this.phase === "briefing") return this.begin();
    if (this.phase !== "scene" || this.sceneStage !== "result") return;
    if (this.sceneIndex >= this.bp.scenes.length - 1) return this.finish(this.outcome ?? "victory");
    this.enterScene(this.sceneIndex + 1);
  }
  /** Lets the group skip a scene's check when nobody wants to roll (counts as a failure). */
  skipScene() {
    if (this.phase !== "scene" || this.sceneStage !== "open" || this.isFightScene()) return;
    this.addDoom(1);
    this.sceneStage = "result";
    this.lastCheck = undefined;
    this.pendingRoll = undefined;
    this.emit();
  }
  finish(outcome) {
    this.outcome = outcome;
    this.phase = "epilogue";
    this.say(
      "story",
      outcome === "victory" ? this.story.epilogue.victory : this.story.epilogue.defeat,
    );
    this.emit();
  }
  /** What the final fight will look like given the clues found and the doom clock. */
  finalFightModifiers() {
    const bp = this.bp;
    const lairClues = bp.clues.filter((c) => c.pointsTo === "lair" && this.found.has(c.id)).length;
    const ready = lairClues >= 2;
    const late = this.doom >= bp.doom.max;
    return {
      extraMinion: this.doom >= 3,
      lairClues,
      surprised: ready && !late ? "enemies" : late && !ready ? "heroes" : undefined,
    };
  }
  startCombat() {
    if (this.phase !== "scene" || this.sceneStage !== "open" || !this.isFightScene()) return [];
    const bp = this.bp;
    const { bp: scene, text } = this.scene();
    const boss = scene.kind === "boss";
    const heroes = bp.heroIds.map((id) => {
      const c = heroCombatant(HERO_BY_ID[id], bp.level);
      c.hp = Math.max(1, Math.min(c.maxHp, this.heroHp[id] ?? c.maxHp));
      return c;
    });
    const ids = [...(scene.encounter?.monsterIds ?? [])];
    let surprised;
    if (this.fights === 0 && TWIST_BY_ID[bp.twistId]?.effect === "traitor") surprised = "heroes";
    if (boss) {
      const mods = this.finalFightModifiers();
      if (mods.extraMinion) {
        const entourage = BOSS_BY_ID[bp.bossId]?.entourage ?? [];
        const minion =
          entourage.find((m) => (MONSTER_BY_ID[m]?.cr ?? 9) <= 0.5) ??
          entourage.find((m) => MONSTER_BY_ID[m]);
        if (minion) ids.push(minion);
      }
      surprised = mods.surprised ?? surprised;
    }
    const enemies = ids.map((id, i) => {
      const b = BOSS_BY_ID[id];
      if (b) {
        const c = bossCombatant(b, bp.bossCR, `b${this.fights}`, bp.heroIds.length);
        c.name = bp.villain.name;
        return c;
      }
      return monsterCombatant(MONSTER_BY_ID[id], `f${this.fights}m${i}`);
    });
    const all = [...heroes, ...enemies];
    const base = { potions: this.potions, surprised, summon: summonFactory(bp.bossCR) };
    const opts = applyDimension(this.rng, DIMENSION_BY_ID[bp.dimensionId], all, base);
    opts.potions = this.potions;
    this.engine = new CombatEngine(this.rng, all, opts);
    this.surprise = surprised;
    this.fights++;
    this.phase = "combat";
    if (text.combatIntro) this.say("story", text.combatIntro);
    if (boss && this.story.villain.taunts[0])
      this.say("story", `${bp.villain.name}: “${this.story.villain.taunts[0]}”`);
    const ev = this.engine.start();
    this.emit();
    return ev;
  }
  /** Hero ids (not combatant ids) still to plan this phase. */
  waitingHeroes() {
    return this.engine?.pendingHeroes().map((c) => c.refId) ?? [];
  }
  /** `naturals`: d20s rolled at the table for the action's attack rolls. */
  plan(heroId: string, actionId: string, targetId?: string, naturals?: number[]) {
    if (!this.engine || this.phase !== "combat") return { ok: false, error: "No fight" };
    const res = this.engine.plan(`hero-${heroId}`, actionId, targetId, naturals);
    if (res.ok) this.emit();
    return res;
  }
  unplan(heroId) {
    this.engine?.unplan(`hero-${heroId}`);
    this.emit();
  }
  autoPlan(heroIds?: string[]) {
    if (!this.engine) return;
    const ids = heroIds
      ? heroIds.map((h) => `hero-${h}`)
      : this.engine.pendingHeroes().map((c) => c.id);
    for (const id of ids)
      if (this.engine.pendingHeroes().some((c) => c.id === id)) this.engine.autoPlan(id);
    this.emit();
  }
  /** Advances one side-phase. Returns the events to animate ([] while waiting for plans). */
  combatStep() {
    const e = this.engine;
    if (!e || this.phase !== "combat" || e.phase === "over") return [];
    const ev = e.advance();
    for (const x of ev)
      if (x.t === "phase") {
        const taunt = this.story?.villain.taunts[Math.min(2, e.byId(x.actorId)?.phaseIndex ?? 1)];
        if (taunt) this.say("story", `${this.bp.villain.name}: “${taunt}”`);
      }
    this.emit();
    return ev;
  }
  combatOver() {
    return this.engine?.phase === "over";
  }
  /** Call after the final events have been shown. Applies the aftermath and moves on. */
  endCombat() {
    const e = this.engine;
    if (!e || e.phase !== "over" || this.phase !== "combat") return null;
    const bp = this.bp;
    const { bp: scene } = this.scene();
    const boss = scene.kind === "boss";
    const won = e.outcome === "victory";
    this.potions = e.potions;
    for (const c of e.side("heroes"))
      this.heroHp[c.refId] = c.downed || c.defeated ? 0 : Math.min(c.hp, c.maxHp);
    this.engine = undefined;
    const result = {
      outcome: won ? "victory" : "defeat",
      rounds: e.round,
      boss,
      clueIds: [],
      doomDelta: 0,
      healed: {},
    };
    this.lastFight = result;
    if (boss) {
      this.say("combat", won ? `${bp.villain.name} falls.` : "The party is overwhelmed.");
      this.finish(won ? "victory" : "defeat");
      return result;
    }
    if (won) {
      result.clueIds = scene.clueIds.filter((id) => !this.found.has(id));
      for (const id of result.clueIds) this.found.add(id);
      this.say("combat", "The fight is won.");
    } else {
      result.doomDelta = 2;
      this.addDoom(2);
      this.say("combat", "The party is driven off, battered but alive. The villain gains ground.");
    }
    result.healed = this.shortRest();
    this.phase = "scene";
    this.sceneStage = "result";
    this.emit();
    return result;
  }
  clueText(id) {
    return this.story?.clues.find((c) => c.id === id)?.text ?? "";
  }
}

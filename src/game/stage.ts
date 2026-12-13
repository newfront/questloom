import Phaser from "phaser";
import { DIMENSION_BY_ID } from "../core/data/dimensions";
import { HERO_BY_ID } from "../core/data/heroes";
import { WORLD_BY_ID } from "../core/data/worlds";
import { STATUS_LABELS } from "../core/rules/statuses";
import { Actor, damageColor } from "./actors";
import { ART } from "./assets";
import { DiceTray, type CheckRoll } from "./dice";
import { Atmosphere } from "./render/atmosphere";
import { Backdrop, VIEW_W } from "./render/backdrop";
import {
  PAINTED_MOODS,
  PAINTED_SETS,
  paintedGrade,
  paintedKey,
  paintedSetFor,
  type PaintedSet,
} from "./render/painted";
import { hexToInt, mix } from "./render/palette";

/**
 * The Stage: a single Phaser 4 scene that renders the campaign as a 2.5D side-view diorama.
 * Modes: designer (slow parallax pan behind the Campaign Designer), explore (party walks the
 * lane), combat (formations + animated playback of engine events).
 */

/** What the backdrop shows: a world and dimension at a time of day, optionally a location kind. */
export interface StageEnv {
  worldId: string;
  dimensionId: string;
  time: string;
  location?: string;
  seed: string;
  /**
   * The backdrop: a painted scene's ID (painted.ts PAINTED_SETS) or "procedural". By default, the
   * best painted scene with the painted art style, else procedural.
   */
  backdrop?: string;
  /** Effects to switch off (all are on by default); the backdrop viewer's toggles. */
  fx?: Partial<Record<StageEffect, boolean>>;
}
export type StageEffect = "weather" | "fog" | "lights" | "aurora" | "vignette";

const WORLD_W = 2560;
/** Weather that falls from the sky, so it stays outside caves and halls. */
const SKY_WEATHER = new Set(["rain", "snow", "leaves"]);
const HERO_SLOTS = [
  { x: 470, y: 600 },
  { x: 330, y: 650 },
  { x: 420, y: 680 },
  { x: 250, y: 585 },
  { x: 180, y: 665 },
];
const ENEMY_SLOTS = [
  { x: 820, y: 605 },
  { x: 930, y: 660 },
  { x: 1050, y: 590 },
  { x: 1130, y: 670 },
  { x: 760, y: 680 },
  { x: 1180, y: 600 },
  { x: 990, y: 700 },
  { x: 870, y: 570 },
];
class StageScene extends Phaser.Scene {
  static KEY = "stage";
  backdrop;
  atmos;
  env;
  actors = new Map();
  mode = "designer";
  panTween;
  readyResolve;
  ready = new Promise<void>((r) => (this.readyResolve = r));
  speed = 1;
  lookupAction: (
    actorId: string,
    actionId: string,
  ) => { tags: string[]; icon?: string } | undefined = () => undefined;
  onTap: ((combatantId: string) => void) | undefined;
  dice: DiceTray;
  /** Combatants glowing as targets the player may pick. */
  targets = new Set<string>();
  constructor() {
    super(StageScene.KEY);
  }
  preload() {
    for (const info of Object.values(ART))
      if (info.format === "svg")
        this.load.svg(info.key, info.url, { width: info.w, height: info.h });
      else this.load.image(info.key, info.url);
  }
  create() {
    this.cameras.main.setBounds(0, 0, WORLD_W, 720);
    this.dice = new DiceTray(this);
    this.readyResolve();
  }
  /** The big center-screen d20 for a skill check; resolves once the verdict is showing. */
  async rollCheck(roll: CheckRoll) {
    await this.ready;
    await this.dice.rollCheck(roll);
  }
  /** Glows the combatants the player may pick right now; an empty list clears them. */
  setTargets(ids: string[]) {
    const next = new Set(ids);
    if (next.size === this.targets.size && [...next].every((id) => this.targets.has(id))) return;
    for (const id of this.targets) if (!next.has(id)) this.actors.get(id)?.setTargetable(false);
    this.targets = next;
    for (const id of next) this.markTarget(id);
  }
  private markTarget(id: string) {
    const a = this.actors.get(id);
    a?.setTargetable(true, a.facing === -1 ? "foe" : "ally");
  }
  /** Brightens one target (under the pointer, or its button is hovered); null brightens none. */
  focusTarget(id: string | null) {
    for (const t of this.targets) this.actors.get(t)?.setTargetFocus(t === id, id !== null);
  }
  /** Bumped by every setEnvironment call, so only the latest one builds. */
  envToken = 0;
  async setEnvironment(env: StageEnv, transition = true) {
    await this.ready;
    if (this.env && JSON.stringify(this.env) === JSON.stringify(env)) return;
    const token = ++this.envToken;
    const world = WORLD_BY_ID[env.worldId];
    const dim = DIMENSION_BY_ID[env.dimensionId];
    // Load a painted scene's layers while the old scene still shows; if they fail, procedural.
    let painted = this.paintedFor(env);
    if (painted && !(await this.loadPainted(painted))) painted = null;
    if (token !== this.envToken) return;
    const cam = this.cameras.main;
    if (transition && this.backdrop)
      await new Promise<void>((r) => {
        cam.fadeOut(220, 0, 0, 0);
        cam.once("camerafadeoutcomplete", () => r());
      });
    if (token !== this.envToken) return;
    this.backdrop?.destroy();
    this.atmos?.destroy();
    this.env = env;
    this.backdrop = new Backdrop(this, {
      world,
      dimension: dim,
      time: env.time,
      location: env.location,
      seed: env.seed,
      worldWidth: WORLD_W,
      painted,
      grade: painted && paintedGrade(painted, env.time, dim?.visuals),
      fx: env.fx,
    });
    this.backdrop.build();
    const mood = (painted && PAINTED_MOODS[painted.id]) || {};
    const p = { ...this.backdrop.palette, accent: mood.accent ?? this.backdrop.palette.accent };
    // Underground or under a roof: lit by torches and glows, and the weather stays outside.
    const indoor = !!painted?.indoor || world.id === "underreach" || env.location === "cavern";
    const dark =
      env.time === "night" || env.time === "dusk" || indoor || (dim?.visuals.brightness ?? 1) < 0.8;
    this.atmos = new Atmosphere(this, p, {
      particles: [
        ...(dim?.visuals.particles ?? []),
        ...world.weather,
        ...(mood.particles ?? []),
      ].filter((kind) => !indoor || !SKY_WEATHER.has(kind)),
      fog: dim && dim.id !== "waking-world" ? p.fog : world.palette.fog,
      fogDensity: Math.max(dim?.visuals.fogDensity ?? 0.12, env.time === "dawn" ? 0.35 : 0.12),
      dark,
      worldWidth: WORLD_W,
      // A painting already has its time's darkness: a near-white ambient and a softer vignette
      // keep it as painted, so the lights only add.
      ambient: painted ? mix("#e4e6f0", p.skyBottom, 0.15) : undefined,
      vignette: painted ? 0.28 : undefined,
      fx: env.fx,
    });
    this.atmos.build();
    if (!painted) this.atmos.addAccentLights([400, 1150, 1900, 2350]);
    else if (mood.lights) this.atmos.addAccentLights(mood.lights, 0.7);
    const lit = dark && env.fx?.lights !== false;
    for (const img of this.backdrop.litImages()) img.setLighting(lit);
    for (const a of this.actors.values()) a.sprite.setLighting(lit);
    cam.setBackgroundColor(hexToInt(p.skyBottom));
    if (transition) cam.fadeIn(320, 0, 0, 0);
  }
  /** The painted scene an environment asks for: by ID, or the best match for the art style. */
  paintedFor(env: StageEnv): PaintedSet | null {
    if (env.backdrop === "procedural") return null;
    if (env.backdrop) return PAINTED_SETS[env.backdrop] ?? null;
    return paintedSetFor(env.worldId, env.location, env.time);
  }
  /** Loads a painted scene's layers (once; textures stay cached). Resolves false if any fail. */
  async loadPainted(set: PaintedSet) {
    const urls = Object.values(set.layers);
    const missing = urls.filter((url) => !this.textures.exists(paintedKey(url)));
    if (missing.length) {
      await new Promise<void>((resolve) => {
        for (const url of missing) this.load.image(paintedKey(url), url);
        this.load.once(Phaser.Loader.Events.COMPLETE, () => resolve());
        this.load.start();
      });
    }
    return urls.every((url) => this.textures.exists(paintedKey(url)));
  }
  /** Centers the party's light on the heroes on stage, a little above their heads' line. */
  lightParty() {
    const light = this.atmos?.partyLight;
    const heroes = [...this.actors.values()].filter((a) => a.facing === 1 && a.root.visible);
    if (!light || !heroes.length) return;
    const x = heroes.reduce((sum, a) => sum + a.root.x, 0) / heroes.length;
    light.setPosition(x, Math.min(...heroes.map((a) => a.root.y)) - 120);
  }
  /** Holds the camera at a scroll position (stops the designer's pan); the backdrop viewer's scrub. */
  holdCamera(scrollX: number) {
    this.panTween?.stop();
    this.panTween = undefined;
    const cam = this.cameras.main;
    cam.stopFollow();
    cam.scrollX = Phaser.Math.Clamp(scrollX, 0, WORLD_W - VIEW_W);
  }
  get palette() {
    return this.backdrop?.palette;
  }
  async showDesigner(heroIds) {
    await this.ready;
    this.mode = "designer";
    this.clearActors();
    const cam = this.cameras.main;
    cam.stopFollow();
    this.panTween?.stop();
    const center = WORLD_W / 2;
    cam.scrollX = center - VIEW_W / 2 - 260;
    this.panTween = this.tweens.add({
      targets: cam,
      scrollX: center - VIEW_W / 2 + 260,
      duration: 14000,
      yoyo: true,
      repeat: -1,
      ease: "Sine.easeInOut",
    });
    heroIds.forEach((id, i) => {
      const hero = HERO_BY_ID[id];
      if (!hero) return;
      const slot = HERO_SLOTS[i % HERO_SLOTS.length];
      this.addActor(
        `hero-${id}`,
        hero.art,
        hero.name.split(" ")[0],
        1100 + (slot.x - 330) * 1.1,
        slot.y,
        1,
        { lit: !!this.atmos?.dark },
      );
    });
    this.lightParty();
  }
  async explore(heroIds) {
    await this.ready;
    this.mode = "explore";
    this.panTween?.stop();
    this.clearActors();
    const cam = this.cameras.main;
    cam.stopFollow();
    cam.scrollX = 0;
    const actors = heroIds.map((id, i) => {
      const hero = HERO_BY_ID[id];
      const slot = HERO_SLOTS[i % HERO_SLOTS.length];
      return this.addActor(
        `hero-${id}`,
        hero.art,
        hero.name.split(" ")[0],
        -160 - i * 90,
        slot.y,
        1,
        { lit: !!this.atmos?.dark },
      );
    });
    const leader = actors[0];
    if (!leader) return;
    cam.startFollow(leader.root, false, 0.06, 0.06, -260, 0);
    const walk = 1250;
    // The party carries its light as it walks in.
    const follow = () => this.lightParty();
    this.events.on(Phaser.Scenes.Events.UPDATE, follow);
    await Promise.all(
      actors.map((a, i) =>
        a.moveTo(walk - i * 95 + (HERO_SLOTS[i % 5].x - 330) * 0.4, a.homeY, 3600 / this.speed),
      ),
    );
    this.events.off(Phaser.Scenes.Events.UPDATE, follow);
    this.lightParty();
    cam.stopFollow();
  }
  async beginCombat(snapshot) {
    await this.ready;
    this.mode = "combat";
    this.panTween?.stop();
    const cam = this.cameras.main;
    cam.stopFollow();
    const baseX = Phaser.Math.Clamp(cam.scrollX, 0, WORLD_W - VIEW_W);
    this.tweens.add({ targets: cam, zoom: 1.04, duration: 600, ease: "Sine.easeOut" });
    const heroes = snapshot.combatants.filter((c) => c.side === "heroes");
    const enemies = snapshot.combatants.filter((c) => c.side === "enemies");
    const moves = [];
    heroes.forEach((c, i) => {
      const slot = HERO_SLOTS[i % HERO_SLOTS.length];
      let a = this.actors.get(c.id);
      if (!a)
        a = this.addActor(c.id, c.art, c.name, baseX - 120, slot.y, 1, {
          lit: !!this.atmos?.dark,
          bar: true,
        });
      else a.setFacing(1);
      a.homeX = baseX + slot.x;
      a.homeY = slot.y;
      moves.push(a.moveTo(a.homeX, a.homeY, 700 / this.speed));
    });
    enemies.forEach((c, i) => {
      const slot = this.enemySlot(c.kind === "boss", i);
      const a = this.addActor(c.id, c.art, c.name, baseX + VIEW_W + 160, slot.y, -1, {
        lit: !!this.atmos?.dark,
        bar: true,
        tint: c.tint,
        scale: scaleFor(c.art, c.kind),
      });
      a.homeX = baseX + slot.x;
      a.homeY = slot.y;
      moves.push(a.moveTo(a.homeX, a.homeY, 900 / this.speed));
    });
    await Promise.all(moves);
    this.updateCombat(snapshot);
    if (this.atmos?.partyLight) this.atmos.partyLight.setPosition(baseX + 380, 560);
  }
  bossPlaced = false;
  enemySlot(boss, i) {
    if (boss) {
      this.bossPlaced = true;
      return { x: 1010, y: 650 };
    }
    const slots = this.bossPlaced
      ? ENEMY_SLOTS.filter((s) => Math.abs(s.x - 1010) > 70 || Math.abs(s.y - 650) > 40)
      : ENEMY_SLOTS;
    return slots[i % slots.length];
  }
  updateCombat(s) {
    for (const c of s.combatants) {
      const a = this.actors.get(c.id);
      if (!a) continue;
      a.setHp(c.hp, c.maxHp, c.tempHp);
      a.setStatuses(c.statuses.map((st) => STATUS_LABELS[st.id]?.icon ?? "").filter(Boolean));
      a.setHighlight(
        s.phase === "heroes" &&
          c.side === "heroes" &&
          !c.planned &&
          !c.downed &&
          !c.defeated &&
          s.waitingFor.includes(c.id),
      );
      if (c.defeated && c.side === "enemies" && a.root.visible) a.vanish();
      if ((c.downed || (c.defeated && c.side === "heroes")) && !a.down) a.knockDown();
      if (!c.downed && !c.defeated && a.down) a.standUp();
    }
    this.showIntents(s.intents);
  }
  showIntents(intents) {
    for (const a of this.actors.values()) if (a.facing === -1) a.setIntent(null);
    for (const i of intents) {
      const a = this.actors.get(i.actorId);
      if (!a) continue;
      const targets = i.targetIds.map((t) => this.actors.get(t)?.opts.name).filter(Boolean);
      a.setIntent(
        `${i.icon} ${i.actionName}${targets.length ? " → " + (targets.length > 2 ? `${targets.length} heroes` : targets.join(", ")) : ""}`,
        i.telegraph,
      );
    }
  }
  async play(events, after) {
    const wait = (ms: number) =>
      new Promise<void>((r) => this.time.delayedCall(ms / this.speed, () => r()));
    for (let i = 0; i < events.length; i++) {
      const e = events[i];
      switch (e.t) {
        case "initiative":
          await this.banner(
            "Roll for initiative!",
            `Heroes ${e.heroes} · Enemies ${e.enemies} — ${e.first === "heroes" ? "heroes act first" : "enemies act first"}`,
            "#ffe08a",
            1500,
          );
          break;
        case "round":
          if (e.round > 1) await this.banner(`Round ${e.round}`, "", "#fff3d6", 650);
          break;
        case "act": {
          const actor = this.actors.get(e.actorId);
          if (!actor) break;
          const info = this.lookupAction(e.actorId, e.actionId);
          const tags = info?.tags ?? [];
          const target = this.actors.get(e.targetIds[0]);
          const self = e.targetIds.length === 1 && e.targetIds[0] === e.actorId;
          actor.setHighlight(true);
          this.floatText(
            actor.head().x,
            actor.head().y - 30,
            `${info?.icon ?? ""} ${e.actionName}${e.legendary ? " (legendary)" : ""}`.trim(),
            "#fff3d6",
            17,
            900,
          );
          if (
            target &&
            !self &&
            target.facing !== actor.facing &&
            (tags.includes("melee") ||
              (!tags.includes("ranged") &&
                !tags.includes("spell") &&
                !tags.includes("aoe") &&
                !tags.includes("heal") &&
                !tags.includes("buff")))
          )
            await actor.lunge(
              target.root.x,
              Math.min(140, Math.abs(target.root.x - actor.root.x) * 0.35),
            );
          else if (target && !self && target.facing !== actor.facing)
            await Promise.all(
              e.targetIds.map((id) =>
                this.projectile(
                  actor,
                  this.actors.get(id),
                  tags.includes("spell") ? 0xffe08a : 0xffffff,
                ),
              ),
            );
          else await wait(260);
          actor.setHighlight(false);
          break;
        }
        case "roll": {
          const who = this.actors.get(e.targetId ?? e.actorId);
          if (!who) break;
          const isSave = e.label.includes("save");
          const ok = e.success;
          const txt = e.crit
            ? `CRIT! ${e.natural}`
            : e.fumble
              ? `1 — miss`
              : isSave
                ? `${ok ? "saved" : "failed"} (${e.total})`
                : `${ok ? "hit" : "miss"} (${e.total})`;
          this.dice.quick(who.head().x - 30, who.head().y + 12, e);
          this.floatText(
            who.head().x + 40,
            who.head().y + 10,
            txt,
            e.crit ? "#ffd84a" : ok ? "#c8f7b0" : "#d6d3e0",
            e.crit ? 22 : 16,
            900,
          );
          if (e.crit) this.cameras.main.shake(180, 0.006);
          await wait(e.crit ? 420 : 220);
          break;
        }
        case "damage": {
          const a = this.actors.get(e.targetId);
          if (!a) break;
          a.flash(e.crit ? 0xffe08a : 0xffffff);
          a.recoil(a.facing === 1 ? a.root.x + 100 : a.root.x - 100);
          a.setHp(e.hp, e.maxHp, e.tempHp);
          const p = a.chest();
          this.floatText(
            p.x,
            p.y,
            `-${e.amount}${e.note === "resisted" ? " (resist)" : e.note === "vulnerable" ? " (weak!)" : e.note === "immune" ? " immune" : ""}`,
            damageColor(e.type),
            e.crit ? 30 : 24,
            950,
          );
          await wait(260);
          break;
        }
        case "heal":
        case "regen": {
          const a = this.actors.get(e.targetId);
          if (!a) break;
          const p = a.chest();
          this.sparkle(p.x, p.y, 0x8dff9a);
          this.floatText(p.x, p.y, `+${e.amount}`, "#8dff9a", 24, 900);
          if (e.t === "heal") a.setHp(e.hp, e.maxHp);
          await wait(260);
          break;
        }
        case "temp": {
          const a = this.actors.get(e.targetId);
          if (a)
            this.floatText(a.chest().x, a.chest().y - 24, `+${e.amount} temp`, "#8fd8ff", 18, 900);
          break;
        }
        case "downed": {
          const a = this.actors.get(e.targetId);
          if (a) {
            a.knockDown();
            this.floatText(
              a.head().x,
              a.head().y,
              a.facing === 1 ? "Down!" : "Collapses…",
              "#ff9a8a",
              20,
              900,
            );
          }
          await wait(300);
          break;
        }
        case "defeated": {
          const a = this.actors.get(e.targetId);
          if (!a) break;
          if (a.facing === -1) {
            this.puff(a.chest().x, a.chest().y);
            await a.vanish();
          } else {
            a.knockDown();
            a.sprite.setAlpha(0.45);
          }
          break;
        }
        case "revived": {
          const a = this.actors.get(e.targetId);
          if (a) {
            a.standUp();
            this.sparkle(a.chest().x, a.chest().y, 0xfff0a8);
            this.floatText(a.head().x, a.head().y, "Back up!", "#fff0a8", 20, 900);
          }
          await wait(300);
          break;
        }
        case "deathSave": {
          const a = this.actors.get(e.targetId);
          if (a)
            this.floatText(
              a.head().x,
              a.head().y,
              `Death save ${e.natural}: ${e.successes}✓ ${e.failures}✗${e.stable ? " (stable)" : ""}`,
              "#e6e1ff",
              15,
              1100,
            );
          await wait(450);
          break;
        }
        case "phase":
          this.actors.get(e.actorId)?.flash(0xff5a4a);
          this.cameras.main.shake(400, 0.01);
          await this.banner(e.name, e.taunt ? `“${e.taunt}”` : "", "#ff9a8a", 1900);
          break;
        case "summon": {
          const c = e.combatant;
          const slot = this.enemySlot(false, this.countSide(-1));
          const baseX = this.cameras.main.scrollX;
          const a = this.addActor(c.id, c.art, c.name, baseX + slot.x, slot.y, -1, {
            lit: !!this.atmos?.dark,
            bar: true,
            tint: c.tint,
            scale: scaleFor(c.art, c.kind),
          });
          a.setHp(c.hp, c.maxHp);
          a.appear();
          this.puff(a.chest().x, a.chest().y);
          await wait(380);
          break;
        }
        case "text":
          await wait(150);
          break;
        case "status":
          break;
        case "end":
          await this.banner(
            e.outcome === "victory" ? "Victory!" : "Defeat…",
            "",
            e.outcome === "victory" ? "#ffe08a" : "#ff9a8a",
            1600,
          );
      }
    }
    this.updateCombat(after);
  }
  async endCombat(heroIds) {
    this.setTargets([]);
    const cam = this.cameras.main;
    this.tweens.add({ targets: cam, zoom: 1, duration: 500 });
    for (const [id, a] of [...this.actors.entries()])
      if (a.facing === -1) {
        a.destroy();
        this.actors.delete(id);
      }
    this.bossPlaced = false;
    for (const id of heroIds) {
      const a = this.actors.get(`hero-${id}`);
      a?.standUp();
      a?.setIntent(null);
      a?.setHighlight(false);
      a?.sprite.setAlpha(1);
    }
  }
  async banner(title, sub, color, ms) {
    this.cameras.main;
    const g = this.add
      .container(VIEW_W / 2, 720 * 0.28)
      .setScrollFactor(0)
      .setDepth(9000);
    const bg = this.add.rectangle(0, 0, VIEW_W, sub ? 120 : 84, 0x1d1b2c, 0.72);
    const t = this.add
      .text(0, sub ? -18 : 0, title, {
        fontFamily: "Georgia, serif",
        fontSize: "44px",
        color,
        stroke: "#1d1b2c",
        strokeThickness: 6,
      })
      .setOrigin(0.5);
    g.add([bg, t]);
    if (sub)
      g.add(
        this.add
          .text(0, 30, sub, {
            fontFamily: "Georgia, serif",
            fontSize: "20px",
            color: "#fff3d6",
            wordWrap: { width: VIEW_W - 160 },
            align: "center",
          })
          .setOrigin(0.5),
      );
    g.setAlpha(0).setScale(0.96);
    this.tweens.add({ targets: g, alpha: 1, scale: 1, duration: 180 });
    await new Promise<void>((r) => this.time.delayedCall(ms / this.speed, () => r()));
    this.tweens.add({ targets: g, alpha: 0, duration: 220, onComplete: () => g.destroy() });
  }
  floatText(x, y, text, color, size, ms) {
    const t = this.add
      .text(x, y, text, {
        fontFamily: "system-ui, sans-serif",
        fontStyle: "bold",
        fontSize: `${size}px`,
        color,
        stroke: "#1d1b2c",
        strokeThickness: 5,
      })
      .setOrigin(0.5)
      .setDepth(8000);
    this.tweens.add({
      targets: t,
      y: y - 46,
      alpha: { from: 1, to: 0 },
      duration: ms / this.speed,
      ease: "Quad.easeOut",
      onComplete: () => t.destroy(),
    });
  }
  projectile(from, to, color) {
    if (!to) return Promise.resolve();
    const a = from.chest();
    const b = to.chest();
    const orb = this.add
      .circle(a.x, a.y, 9, color, 1)
      .setDepth(7000)
      .setBlendMode(Phaser.BlendModes.ADD);
    const halo = this.add
      .circle(a.x, a.y, 20, color, 0.35)
      .setDepth(6999)
      .setBlendMode(Phaser.BlendModes.ADD);
    return new Promise<void>((resolve) => {
      this.tweens.add({
        targets: [orb, halo],
        x: b.x,
        y: b.y,
        duration: 320 / this.speed,
        ease: "Quad.easeIn",
        onComplete: () => {
          orb.destroy();
          halo.destroy();
          this.sparkle(b.x, b.y, color);
          resolve();
        },
      });
    });
  }
  sparkle(x, y, tint) {
    const e = this.add
      .particles(x, y, "p-dot", {
        speed: { min: 40, max: 160 },
        lifespan: 500,
        scale: { start: 0.8, end: 0 },
        quantity: 14,
        tint,
        blendMode: Phaser.BlendModes.ADD,
        emitting: false,
      })
      .setDepth(7500);
    e.explode(14);
    this.time.delayedCall(700, () => e.destroy());
  }
  puff(x, y) {
    const e = this.add
      .particles(x, y, "p-dot", {
        speed: { min: 30, max: 120 },
        lifespan: 700,
        scale: { start: 1.6, end: 0 },
        alpha: { start: 0.6, end: 0 },
        quantity: 18,
        tint: 0xd9d3c7,
        emitting: false,
      })
      .setDepth(7500);
    e.explode(18);
    this.time.delayedCall(900, () => e.destroy());
  }
  addActor(
    id: string,
    art: string,
    name: string,
    x: number,
    y: number,
    facing: 1 | -1,
    o: { lit?: boolean; bar?: boolean; tint?: number; scale?: number } = {},
  ) {
    this.actors.get(id)?.destroy();
    const a = new Actor(this, {
      id,
      art,
      name,
      x,
      y,
      facing,
      lit: o.lit,
      showBar: o.bar,
      tint: o.tint,
      scale: o.scale,
    });
    this.actors.set(id, a);
    a.sprite
      .setInteractive({ useHandCursor: true })
      .on("pointerdown", () => this.onTap?.(id))
      .on("pointerover", () => this.targets.has(id) && this.focusTarget(id))
      .on("pointerout", () => this.targets.has(id) && this.focusTarget(null));
    if (this.targets.has(id)) this.markTarget(id);
    return a;
  }
  countSide(facing) {
    return [...this.actors.values()].filter((a) => a.facing === facing && a.root.visible).length;
  }
  clearActors() {
    for (const a of this.actors.values()) a.destroy();
    this.actors.clear();
    this.targets.clear();
    this.bossPlaced = false;
  }
}
function scaleFor(art, kind) {
  return (
    ({ "enemies/red-dragon": 0.9, "enemies/owlbear": 0.95, "enemies/troll": 0.95 }[art] ?? 1) *
    (kind === "boss" && art !== "enemies/red-dragon" && art !== "enemies/lich" ? 1.15 : 1)
  );
}
export function createGame(parent: HTMLElement) {
  let resolveStage;
  const stage = new Promise<StageScene>((r) => (resolveStage = r));
  return {
    game: new Phaser.Game({
      type: Phaser.AUTO,
      parent,
      width: VIEW_W,
      height: 720,
      backgroundColor: "#1d1b2c",
      scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
      render: { antialias: true },
      scene: [StageScene],
      callbacks: { postBoot: (g) => resolveStage(g.scene.getScene(StageScene.KEY)) },
    }),
    stage,
  };
}

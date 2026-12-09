import Phaser from "phaser";
import { ART, ART_SCALE } from "./assets";

/**
 * Actors on the depth lane. A y position inside the lane sets perspective scale and draw
 * depth (y-sorting); a soft ellipse shadow stays glued to the ground. Animations are
 * procedural tweens so the SVG art needs no frame sheets.
 */
const laneT = (y) => Phaser.Math.Clamp((y - 520) / 170, 0, 1);
const perspectiveScale = (y) => Phaser.Math.Linear(0.8, 1.05, laneT(y));
const DAMAGE_COLORS = {
  fire: "#ff8a3d",
  cold: "#8fd8ff",
  lightning: "#fff36b",
  thunder: "#c9b8ff",
  acid: "#9cf04a",
  poison: "#7bd65a",
  necrotic: "#b98cff",
  radiant: "#fff0a8",
  force: "#ff9df2",
  psychic: "#ff7ad1",
  slashing: "#ffffff",
  piercing: "#ffffff",
  bludgeoning: "#ffffff",
};
export const damageColor = (type) => DAMAGE_COLORS[type] ?? "#ffffff";
export class Actor {
  scene;
  opts;
  root;
  sprite;
  shadow;
  bar;
  nameText;
  statusText;
  intentText;
  ring;
  /** Pulsing ring at the feet of a combatant the player may pick as a target. */
  targetRing;
  targetable = false;
  focused = false;
  dimmed = false;
  glowColor = 0xff7a45;
  /** Bouncing marker over the target the player is about to pick. */
  focusMark;
  focusTween: Phaser.Tweens.Tween | undefined;
  glow: Phaser.Filters.Glow | undefined;
  glowTween: Phaser.Tweens.Tween | undefined;
  idle;
  baseScale;
  /** The sprite's own scale: baseScale over the texture's resolution (2× painted art). */
  spriteScale;
  facing;
  homeX;
  homeY;
  down = false;
  constructor(scene, opts) {
    this.scene = scene;
    this.opts = opts;
    const info = ART[opts.art];
    const key = info && scene.textures.exists(info.key) ? info.key : "__MISSING";
    this.baseScale = ART_SCALE * (opts.scale ?? 1);
    this.spriteScale = this.baseScale / (info?.res ?? 1);
    this.facing = opts.facing;
    this.homeX = opts.x;
    this.homeY = opts.y;
    this.root = scene.add.container(opts.x, opts.y);
    const w = info ? info.w : 256;
    this.shadow = scene.add.ellipse(
      0,
      0,
      w * 0.42 * this.baseScale * (opts.scale && opts.scale > 1.2 ? 1.2 : 1),
      22 * this.baseScale,
      0,
      0.32,
    );
    this.ring = scene.add
      .ellipse(0, 0, w * 0.5 * this.baseScale, 30 * this.baseScale)
      .setStrokeStyle(4, 0xffe08a, 0.95)
      .setFillStyle(0xffe08a, 0.12)
      .setVisible(false);
    this.targetRing = scene.add
      .ellipse(0, 0, w * 0.56 * this.baseScale, 34 * this.baseScale)
      .setVisible(false);
    this.sprite = scene.add.image(0, 0, key).setOrigin(0.5, info ? info.originY : 1);
    this.sprite.setScale(this.spriteScale * opts.facing, this.spriteScale);
    if (opts.tint !== undefined) this.sprite.setTint(opts.tint);
    if (opts.lit) this.sprite.setLighting(true);
    const top = -(info ? info.h - 20 : 300) * this.baseScale;
    this.nameText = scene.add
      .text(0, top - 30, opts.name, {
        fontFamily: "Georgia, serif",
        fontSize: "17px",
        color: "#fff8e6",
        stroke: "#1d1b2c",
        strokeThickness: 4,
      })
      .setOrigin(0.5, 1);
    this.statusText = scene.add.text(0, top - 52, "", { fontSize: "18px" }).setOrigin(0.5, 1);
    this.root.add([
      this.shadow,
      this.ring,
      this.targetRing,
      this.sprite,
      this.nameText,
      this.statusText,
    ]);
    if (opts.showBar) {
      const bw = 86;
      const bg = scene.add.rectangle(0, top - 18, 90, 12, 0x1d1b2c, 0.85).setOrigin(0.5);
      const fill = scene.add.rectangle(-43, top - 18, bw, 8, 0x6fdc5a).setOrigin(0, 0.5);
      const temp = scene.add.rectangle(-43, top - 18, 0, 8, 0x8fd8ff).setOrigin(0, 0.5);
      const label = scene.add
        .text(49, top - 18, "", {
          fontFamily: "system-ui, sans-serif",
          fontSize: "13px",
          color: "#fff8e6",
          stroke: "#1d1b2c",
          strokeThickness: 3,
        })
        .setOrigin(0, 0.5);
      this.bar = { bg, fill, temp, label };
      this.root.add([bg, fill, temp, label]);
    }
    this.applyLane();
    this.startIdle();
  }
  applyLane() {
    const s = perspectiveScale(this.root.y);
    this.root.setScale(s);
    this.root.setDepth(this.root.y);
  }
  startIdle() {
    this.idle?.stop();
    this.sprite.scaleY = this.spriteScale;
    this.idle = this.scene.tweens.add({
      targets: this.sprite,
      scaleY: this.spriteScale * 1.018,
      duration: 1100 + Math.random() * 500,
      yoyo: true,
      repeat: -1,
      ease: "Sine.easeInOut",
    });
  }
  setFacing(f) {
    this.facing = f;
    this.sprite.scaleX = Math.abs(this.sprite.scaleX) * f;
  }
  moveTo(x, y, duration = 600) {
    return new Promise<void>((resolve) => {
      const bob = this.scene.tweens.add({
        targets: this.sprite,
        y: -6,
        duration: 140,
        yoyo: true,
        repeat: Math.max(1, Math.round(duration / 280)) - 1,
      });
      this.scene.tweens.add({
        targets: this.root,
        x,
        y,
        duration,
        ease: "Sine.easeInOut",
        onUpdate: () => this.applyLane(),
        onComplete: () => {
          bob.stop();
          this.sprite.y = 0;
          this.applyLane();
          resolve();
        },
      });
    });
  }
  setHp(hp, max, temp = 0) {
    if (!this.bar) return;
    const bw = 86;
    const frac = Phaser.Math.Clamp(hp / Math.max(1, max), 0, 1);
    this.bar.fill.width = bw * frac;
    this.bar.fill.fillColor = frac > 0.5 ? 0x6fdc5a : frac > 0.25 ? 0xf2c14e : 0xe5533d;
    this.bar.temp.x = -43 + bw * frac;
    this.bar.temp.width = Math.min(bw * (1 - frac), bw * (temp / Math.max(1, max)));
    this.bar.label.setText(`${hp}${temp ? `+${temp}` : ""}`);
  }
  setStatuses(icons) {
    this.statusText.setText(icons.slice(0, 5).join(""));
  }
  setIntent(text, telegraph = false) {
    if (!text) {
      this.intentText?.destroy();
      this.intentText = undefined;
      return;
    }
    if (!this.intentText) {
      const info = ART[this.opts.art];
      const top = -(info ? info.h - 20 : 300) * this.baseScale;
      this.intentText = this.scene.add
        .text(0, top - 76, "", {
          fontFamily: "system-ui, sans-serif",
          fontSize: "15px",
          color: "#1d1b2c",
          backgroundColor: "#fff3d6",
          padding: { x: 6, y: 3 },
        })
        .setOrigin(0.5, 1);
      this.root.add(this.intentText);
    }
    this.intentText.setText(text);
    this.intentText.setBackgroundColor(telegraph ? "#ffb3a1" : "#fff3d6");
  }
  /**
   * Marks this combatant as a target the player may pick: a pulsing glow around the art (WebGL
   * filters) and a ring at its feet. Foes glow ember, allies green.
   */
  setTargetable(on: boolean, kind: "foe" | "ally" = "foe") {
    if (on === this.targetable) return;
    this.targetable = on;
    this.focused = false;
    this.dimmed = false;
    this.showFocusMark(false);
    this.glowTween?.stop();
    this.glowTween = undefined;
    if (this.glow) {
      this.sprite.filters?.internal.remove(this.glow);
      this.glow = undefined;
    }
    this.targetRing.setScale(1);
    if (!on) {
      this.targetRing.setVisible(false);
      return;
    }
    const color = kind === "foe" ? 0xff7a45 : 0x8dff9a;
    this.glowColor = color;
    this.targetRing.setStrokeStyle(4, color, 0.95).setFillStyle(color, 0.14).setVisible(true);
    if (this.scene.renderer.type === Phaser.WEBGL) {
      if (!this.sprite.filters) this.sprite.enableFilters();
      // The glow's reach is in texture pixels: scale it by the art's resolution (2× painted).
      const reach = ART[this.opts.art]?.res ?? 1;
      this.glow = this.sprite.filters.internal.addGlow(color, 3, 0, reach, false, 10, 14);
    }
    const pulse = { t: 0 };
    this.glowTween = this.scene.tweens.add({
      targets: pulse,
      t: 1,
      duration: 650,
      yoyo: true,
      repeat: -1,
      ease: "Sine.easeInOut",
      onUpdate: () => {
        const k = this.focused ? 2.2 : this.dimmed ? 0.45 : 1;
        if (this.glow) this.glow.outerStrength = (3 + 4 * pulse.t) * k;
        this.targetRing.setAlpha(this.focused ? 1 : this.dimmed ? 0.35 : 0.55 + 0.45 * pulse.t);
      },
    });
  }
  /**
   * The target under the pointer (or whose button is hovered) turns gold, with a larger ring and a
   * bouncing marker; `dim` quiets the other targets so the focused one stands out.
   */
  setTargetFocus(on: boolean, dim = false) {
    this.focused = on && this.targetable;
    this.dimmed = dim && this.targetable && !this.focused;
    if (this.glow) this.glow.color = this.focused ? 0xfff0a8 : this.glowColor;
    this.targetRing.setScale(this.focused ? 1.25 : 1);
    this.showFocusMark(this.focused);
  }
  private showFocusMark(on: boolean) {
    this.focusTween?.stop();
    this.focusTween = undefined;
    if (!on) {
      this.focusMark?.setVisible(false);
      return;
    }
    const info = ART[this.opts.art];
    const y = -(info ? info.h - 20 : 300) * this.baseScale - 92;
    if (!this.focusMark) {
      this.focusMark = this.scene.add
        .text(0, y, "▼", {
          fontFamily: "system-ui, sans-serif",
          fontSize: "30px",
          color: "#ffe08a",
          stroke: "#1d1b2c",
          strokeThickness: 6,
        })
        .setOrigin(0.5, 1);
      this.root.add(this.focusMark);
    }
    this.focusMark.setVisible(true).setY(y);
    this.focusTween = this.scene.tweens.add({
      targets: this.focusMark,
      y: y - 12,
      duration: 380,
      yoyo: true,
      repeat: -1,
      ease: "Sine.easeInOut",
    });
  }
  setHighlight(on) {
    this.ring.setVisible(on);
  }
  setNameColor(color) {
    this.nameText.setColor(color);
  }
  flash(color = 0xffffff) {
    this.sprite.setTint(color).setTintMode(Phaser.TintModes.FILL);
    this.scene.time.delayedCall(90, () => {
      this.sprite.setTintMode(Phaser.TintModes.MULTIPLY);
      if (this.opts.tint !== undefined) this.sprite.setTint(this.opts.tint);
      else this.sprite.clearTint();
    });
  }
  lunge(toward, distance) {
    return new Promise<void>((resolve) => {
      this.scene.tweens.add({
        targets: this.root,
        x: this.root.x + Math.sign(toward - this.root.x) * distance,
        duration: 160,
        yoyo: true,
        ease: "Quad.easeOut",
        onComplete: () => resolve(),
      });
    });
  }
  recoil(fromX) {
    const dir = Math.sign(this.root.x - fromX) || 1;
    this.scene.tweens.add({ targets: this.sprite, x: dir * 12, duration: 70, yoyo: true });
  }
  knockDown() {
    if (this.down) return;
    this.down = true;
    this.idle?.stop();
    this.scene.tweens.add({
      targets: this.sprite,
      angle: -84 * this.facing,
      alpha: 0.75,
      y: -8,
      duration: 320,
      ease: "Quad.easeIn",
    });
  }
  standUp() {
    if (!this.down) return;
    this.down = false;
    this.scene.tweens.add({
      targets: this.sprite,
      angle: 0,
      alpha: 1,
      y: 0,
      duration: 300,
      onComplete: () => this.startIdle(),
    });
  }
  vanish() {
    this.idle?.stop();
    return new Promise<void>((resolve) => {
      this.scene.tweens.add({
        targets: this.root,
        alpha: 0,
        y: this.root.y + 12,
        duration: 520,
        ease: "Quad.easeIn",
        onComplete: () => {
          this.root.setVisible(false);
          resolve();
        },
      });
    });
  }
  appear() {
    this.root.setAlpha(0);
    this.scene.tweens.add({ targets: this.root, alpha: 1, duration: 420 });
  }
  /** World-space point at the actor's chest (for projectiles and floating numbers). */
  chest() {
    const info = ART[this.opts.art];
    const h = (info ? info.h - 20 : 300) * this.baseScale * this.root.scaleY;
    return { x: this.root.x, y: this.root.y - h * 0.55 };
  }
  head() {
    const info = ART[this.opts.art];
    const h = (info ? info.h - 20 : 300) * this.baseScale * this.root.scaleY;
    return { x: this.root.x, y: this.root.y - h - 20 };
  }
  destroy() {
    this.idle?.stop();
    this.glowTween?.stop();
    this.focusTween?.stop();
    this.root.destroy();
  }
}

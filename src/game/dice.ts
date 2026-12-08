import Phaser from "phaser";
import { fmtMod } from "../core/rules/abilities";

/**
 * Visual d20s. They always land on the result the rules engine already rolled; the animation
 * never decides anything. `rollCheck` is the big center-screen roll for a scene's skill check
 * (two dice with advantage or disadvantage); `quick` is a small die beside a combatant for an
 * attack roll or saving throw.
 */

export interface CheckRoll {
  /** Every d20 rolled: two with advantage or disadvantage. */
  rolls: number[];
  /** The die that counts. */
  natural: number;
  modifier: number;
  total: number;
  dc: number;
  success: boolean;
  mode: string;
  /** Who rolls what, e.g. "Pip · Stealth". */
  label: string;
}

export interface QuickRoll {
  natural: number;
  crit?: boolean;
  fumble?: boolean;
}

/** The scene the dice live in; `speed` is the table's animation speed multiplier. */
type DiceScene = Phaser.Scene & { speed: number };

interface Die {
  box: Phaser.GameObjects.Container;
  img: Phaser.GameObjects.Image;
  txt: Phaser.GameObjects.Text;
  scale: number;
}

const KEY = "die-d20";
const TEX = 160;
const TINT = { normal: 0x9d8cff, crit: 0xffcf4a, fumble: 0xff6b5c, dropped: 0x6d6880 };

const reducedMotion = () =>
  typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** A face-on icosahedron in grays (front face lightest, lit from above) so a tint colors it. */
function ensureTexture(scene: Phaser.Scene) {
  if (scene.textures.exists(KEY)) return;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = TEX;
  const ctx = canvas.getContext("2d");
  const c = TEX / 2;
  const R = TEX / 2 - 6;
  const at = (deg: number, r: number) => {
    const a = (deg * Math.PI) / 180;
    return [c + r * Math.cos(a), c + r * Math.sin(a)];
  };
  const hex = [-90, -30, 30, 90, 150, 210].map((d) => at(d, R));
  const tri = [-90, 30, 150].map((d) => at(d, R * 0.56));
  const face = (pts: number[][], fill: string) => {
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (const [x, y] of pts.slice(1)) ctx.lineTo(x, y);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.stroke();
  };
  ctx.lineJoin = "round";
  ctx.lineWidth = 3;
  ctx.strokeStyle = "#4a4a4a";
  // The six rim faces.
  face([tri[0], hex[5], hex[0]], "#c4c4c4");
  face([tri[0], hex[0], hex[1]], "#c4c4c4");
  face([tri[1], hex[1], hex[2]], "#a2a2a2");
  face([tri[1], hex[2], hex[3]], "#8a8a8a");
  face([tri[2], hex[3], hex[4]], "#8a8a8a");
  face([tri[2], hex[4], hex[5]], "#a2a2a2");
  // The three faces that share an edge with the front face.
  face([tri[0], tri[1], hex[1]], "#dedede");
  face([tri[1], tri[2], hex[3]], "#b8b8b8");
  face([tri[2], tri[0], hex[5]], "#dedede");
  face(tri, "#ffffff");
  ctx.lineWidth = 5;
  face(hex, "rgba(0, 0, 0, 0)");
  scene.textures.addCanvas(KEY, canvas);
}

export class DiceTray {
  constructor(private scene: DiceScene) {}

  /** Durations scale with the table's animation speed (`?speed=`). */
  private ms(n: number) {
    return n / Math.max(0.5, this.scene.speed);
  }

  private wait(ms: number) {
    return new Promise<void>((r) => this.scene.time.delayedCall(ms, () => r()));
  }

  private die(x: number, y: number, scale: number, fontPx: number): Die {
    ensureTexture(this.scene);
    const img = this.scene.add.image(0, 0, KEY).setScale(scale).setTint(TINT.normal);
    const txt = this.scene.add
      .text(0, 3 * (fontPx / 40), "", {
        fontFamily: "Georgia, serif",
        fontStyle: "bold",
        fontSize: `${fontPx}px`,
        color: "#1d1b2c",
      })
      .setOrigin(0.5);
    const box = this.scene.add.container(x, y, [img, txt]);
    return { box, img, txt, scale };
  }

  /** Flies a die to (x, y) spinning and flickering through faces, then lands it on `value`. */
  private tumble(d: Die, x: number, y: number, value: number, ms: number) {
    const s = this.scene;
    return new Promise<void>((resolve) => {
      if (reducedMotion()) {
        d.box.setPosition(x, y).setAngle(0);
        d.txt.setText(String(value));
        s.tweens.add({
          targets: d.box,
          alpha: { from: 0, to: 1 },
          duration: 120,
          onComplete: () => resolve(),
        });
        return;
      }
      const flicker = s.time.addEvent({
        delay: 55,
        loop: true,
        callback: () => d.txt.setText(String(Phaser.Math.Between(1, 20))),
      });
      const spin = s.tweens.add({
        targets: d.img,
        scaleX: d.scale * 0.55,
        duration: 85,
        yoyo: true,
        repeat: -1,
      });
      s.tweens.add({ targets: d.box, x, duration: ms, ease: "Cubic.easeOut" });
      s.tweens.add({ targets: d.box, y, duration: ms, ease: "Bounce.easeOut" });
      s.tweens.add({
        targets: d.box,
        angle: 0,
        duration: ms,
        ease: "Cubic.easeOut",
        onComplete: () => {
          flicker.remove();
          spin.stop();
          d.img.setScale(d.scale);
          d.txt.setText(String(value));
          s.tweens.add({
            targets: d.box,
            scale: { from: 1.22, to: 1 },
            duration: 240,
            ease: "Back.easeOut",
          });
          resolve();
        },
      });
    });
  }

  /** A burst of light at a screen position (the dice tray does not scroll with the camera). */
  private burst(x: number, y: number, tint: number) {
    if (!this.scene.textures.exists("p-dot")) return;
    const e = this.scene.add
      .particles(x, y, "p-dot", {
        speed: { min: 60, max: 220 },
        lifespan: 650,
        scale: { start: 1, end: 0 },
        quantity: 24,
        tint,
        blendMode: Phaser.BlendModes.ADD,
        emitting: false,
      })
      .setScrollFactor(0)
      .setDepth(9600);
    e.explode(24);
    this.scene.time.delayedCall(900, () => e.destroy());
  }

  /**
   * The skill check roll, center screen: the dice tumble in and land, then the math and the
   * verdict appear. Resolves once the verdict is showing; the tray lingers, then fades by itself.
   */
  async rollCheck(c: CheckRoll) {
    const s = this.scene;
    const cx = s.scale.width / 2;
    const cy = 290;
    const layer = s.add.container(0, 0).setScrollFactor(0).setDepth(9500).setAlpha(0);
    const mode = c.mode === "normal" ? "" : ` · ${c.mode}`;
    layer.add([
      s.add.rectangle(cx, cy + 24, 620, 320, 0x1d1b2c, 0.74),
      s.add
        .text(cx, cy - 112, `${c.label} · DC ${c.dc}${mode}`, {
          fontFamily: "Georgia, serif",
          fontSize: "24px",
          color: "#fff3d6",
        })
        .setOrigin(0.5),
    ]);
    const xs = c.rolls.length > 1 ? [cx - 100, cx + 100] : [cx];
    const dice = c.rolls.map((_, i) => {
      const d = this.die(xs[i] - 340, cy - 230, 1, 46);
      d.box.setAngle(-540 - Phaser.Math.Between(0, 240));
      layer.add(d.box);
      return d;
    });
    s.tweens.add({ targets: layer, alpha: 1, duration: this.ms(160) });
    await Promise.all(
      dice.map((d, i) => this.tumble(d, xs[i], cy, c.rolls[i], this.ms(900 + i * 140))),
    );

    // Mark the die that counts; dim the one that doesn't.
    const kept = c.rolls.length > 1 && c.rolls[0] !== c.natural ? 1 : 0;
    dice.forEach((d, i) => {
      if (i === kept)
        d.img.setTint(c.natural === 20 ? TINT.crit : c.natural === 1 ? TINT.fumble : TINT.normal);
      else {
        d.img.setTint(TINT.dropped);
        s.tweens.add({ targets: d.box, alpha: 0.45, scale: 0.82, duration: this.ms(260) });
      }
    });
    if (c.natural === 20) {
      s.cameras.main.shake(220, 0.006);
      this.burst(xs[kept], cy, 0xffe08a);
    } else if (c.natural === 1) s.cameras.main.shake(160, 0.004);

    const math = s.add
      .text(cx, cy + 98, `${c.natural} ${fmtMod(c.modifier)} = ${c.total}`, {
        fontFamily: "system-ui, sans-serif",
        fontStyle: "bold",
        fontSize: "30px",
        color: "#fff3d6",
      })
      .setOrigin(0.5)
      .setAlpha(0);
    const verdict = s.add
      .text(cx, cy + 146, c.success ? "Success" : "Failure", {
        fontFamily: "Georgia, serif",
        fontSize: "42px",
        color: c.success ? "#c8f7b0" : "#ff9a8a",
        stroke: "#1d1b2c",
        strokeThickness: 6,
      })
      .setOrigin(0.5)
      .setAlpha(0)
      .setScale(0.85);
    layer.add([math, verdict]);
    s.tweens.add({ targets: math, alpha: 1, duration: this.ms(200) });
    await this.wait(this.ms(320));
    s.tweens.add({
      targets: verdict,
      alpha: 1,
      scale: 1,
      duration: this.ms(240),
      ease: "Back.easeOut",
    });
    await this.wait(this.ms(420));
    s.time.delayedCall(this.ms(1300), () =>
      s.tweens.add({ targets: layer, alpha: 0, duration: 320, onComplete: () => layer.destroy() }),
    );
  }

  /** A small die beside a combatant for an attack roll or save. Does not hold up the fight. */
  quick(x: number, y: number, r: QuickRoll) {
    const s = this.scene;
    const d = this.die(x - 30, y - 40, 0.34, 17);
    d.box.setDepth(8600).setAngle(-300 - Phaser.Math.Between(0, 120));
    this.tumble(d, x, y, r.natural, this.ms(240)).then(() => {
      d.img.setTint(r.crit ? TINT.crit : r.fumble ? TINT.fumble : TINT.normal);
      s.tweens.add({
        targets: d.box,
        alpha: 0,
        delay: this.ms(650),
        duration: 260,
        onComplete: () => d.box.destroy(),
      });
    });
  }
}

import Phaser from "phaser";
import { createRng } from "../../core/rng";
import { paintedKey, type Grade, type PaintedLayer, type PaintedSet } from "./painted";
import { darken, gradeForDimension, gradeForTime, haze, hexToInt, lighten, mix } from "./palette";
import { SILHOUETTES } from "./silhouettes";

export const VIEW_W = 1280;
const BANDS = [
  { id: "far", sf: 0.12, top: 130, height: 420, base: 405, hazeDepth: 0.55, blur: 1.4, depth: -50 },
  { id: "mid", sf: 0.3, top: 250, height: 330, base: 300, hazeDepth: 0.3, blur: 0.7, depth: -40 },
  { id: "near", sf: 0.62, top: 150, height: 390, base: 380, hazeDepth: 0.1, blur: 0, depth: -30 },
  { id: "ground", sf: 1, top: 502, height: 218, base: 0, hazeDepth: 0, blur: 0, depth: -20 },
  { id: "fg", sf: 1.35, top: 610, height: 110, base: 110, hazeDepth: 0, blur: 2.2, depth: 5000 },
];
export const bandWidth = (sf, worldWidth) =>
  Math.ceil(VIEW_W + Math.max(0, worldWidth - VIEW_W) * sf) + 4;
/** The ground's horizon on screen; painted grounds keep 6 transparent rows above it. */
const HORIZON = 520;
const PAINTED_GROUND_Y = HORIZON - 6;
/** Location kinds swap in silhouettes so each scene in a world looks different. */
function layersFor(world, location) {
  const l = { ...world.layers };
  switch (location) {
    case "settlement":
      l.near = world.id === "crossway" ? "skyline" : "skyline";
      break;
    case "ruins":
      l.near = "ruins";
      break;
    case "temple":
      l.near = "ruins";
      l.mid = l.mid === "skyline" ? "spires" : l.mid;
      break;
    case "cavern":
      l.far = "stalactites";
      l.mid = world.id === "underreach" ? "crystals" : "crystals";
      l.near = "mushrooms";
      l.ground = "cavern";
      l.foreground = "rubble";
      break;
    case "shore":
      l.mid = "waves";
      break;
    case "lair":
      l.near = world.id === "underreach" ? "crystals" : "ruins";
      l.foreground = "rubble";
  }
  return l;
}
function isUnderground(world, location) {
  return world.id === "underreach" || location === "cavern";
}
export class Backdrop {
  scene;
  spec;
  palette;
  images = [];
  /** The images on the lane plane (near, ground, foreground), which take the scene's lights. */
  lit = [];
  keys = [];
  floatTweens = [];
  constructor(scene, spec) {
    this.scene = scene;
    this.spec = spec;
    const graded = gradeForDimension(spec.world.palette, spec.dimension);
    this.palette = gradeForTime(
      graded,
      isUnderground(spec.world, spec.location) ? "dusk" : spec.time,
    );
  }
  build() {
    if (this.spec.painted) return this.buildPainted();
    const { spec, palette: p } = this;
    const rng = createRng(`${spec.seed}|backdrop|${spec.world.id}|${spec.location ?? ""}`);
    const layers = layersFor(spec.world, spec.location);
    const night =
      spec.time === "night" || spec.time === "dusk" || isUnderground(spec.world, spec.location);
    this.addSky(rng.fork("sky"), night);
    for (const band of BANDS) {
      const w = bandWidth(band.sf, spec.worldWidth);
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = band.height;
      const ctx = canvas.getContext("2d");
      if (band.blur > 0) ctx.filter = `blur(${band.blur}px)`;
      const bandRng = rng.fork(band.id);
      if (band.id === "ground") this.paintGround(ctx, w, band.height, layers.ground, bandRng);
      else if (band.id === "fg")
        this.paintForeground(ctx, w, band.height, layers.foreground, bandRng);
      else {
        const kind = layers[band.id];
        const base = kind === "stalactites" ? band.height - 20 : band.base;
        const color = haze(
          band.id === "far" ? p.far : band.id === "mid" ? p.mid : p.near,
          p,
          band.hazeDepth,
        );
        const heightScale = band.id === "far" ? 1 : band.id === "mid" ? 0.75 : 0.62;
        SILHOUETTES[kind](ctx, w, bandRng, {
          color,
          accent: p.accent,
          highlight: lighten(color, band.id === "near" ? 0.18 : 0.28),
          baseY: base,
          height: (base - 10) * heightScale,
          night,
          sparse: band.id === "near" ? 1.5 : band.id === "mid" ? 1.2 : 1,
        });
        ctx.filter = "none";
        const fogH = band.height * 0.35;
        const grad = ctx.createLinearGradient(0, band.height - fogH, 0, band.height);
        grad.addColorStop(0, "rgba(0,0,0,0)");
        grad.addColorStop(1, hexA(p.fog, band.id === "near" ? 0.25 : 0.5));
        ctx.fillStyle = grad;
        ctx.fillRect(0, band.height - fogH, w, fogH);
      }
      const key = this.addTexture(`bd-${band.id}`, canvas);
      const y = band.id === "far" && layers.far === "stalactites" ? 0 : band.top;
      const img = this.scene.add
        .image(0, y, key)
        .setOrigin(0, 0)
        .setScrollFactor(band.sf, 0)
        .setDepth(band.depth);
      if (band.id === "fg") img.setAlpha(0.92);
      this.images.push(img);
      if (band.sf >= 0.6) this.lit.push(img);
      this.addFloat(img, band.id, rng);
    }
  }
  /** Dimensions with `float` bob the far and mid layers gently. */
  addFloat(img, band, rng) {
    const float = this.spec.dimension?.visuals.float ?? 0;
    if (float > 0 && (band === "far" || band === "mid"))
      this.floatTweens.push(
        this.scene.tweens.add({
          targets: img,
          y: img.y - float * (band === "far" ? 1 : 0.6),
          duration: 3200 + rng.int(0, 1200),
          yoyo: true,
          repeat: -1,
          ease: "Sine.easeInOut",
        }),
      );
  }
  /**
   * A painted scene (painted.ts): one image per band, its bottom edge on the band's bottom line
   * (the ground's top on the horizon), and the aurora's light added over the sky.
   */
  buildPainted() {
    const { scene, spec } = this;
    const set: PaintedSet = spec.painted;
    const rng = createRng(`${spec.seed}|painted|${set.id}`);
    const add = (layer: PaintedLayer, y: number, originY: number, sf: number, depth: number) => {
      const url = set.layers[layer];
      if (!url || !scene.textures.exists(paintedKey(url))) return null;
      const key = spec.grade ? this.graded(paintedKey(url), layer, spec.grade) : paintedKey(url);
      const img = scene.add
        .image(0, y, key)
        .setOrigin(0, originY)
        .setScrollFactor(sf, 0)
        .setDepth(depth);
      this.images.push(img);
      return img;
    };
    add("sky", 0, 0, 0, -100)?.setDisplaySize(VIEW_W, 720);
    if (spec.fx?.aurora !== false) {
      const aurora = add("aurora", 0, 0, 0, -99);
      if (aurora) {
        // Light painted on black: screen-blended, it only ever brightens the sky behind it.
        aurora.setDisplaySize(VIEW_W, 720).setBlendMode(Phaser.BlendModes.SCREEN).setAlpha(0.9);
        const tween = (props, duration) =>
          this.floatTweens.push(
            scene.tweens.add({
              targets: aurora,
              ...props,
              duration,
              yoyo: true,
              repeat: -1,
              ease: "Sine.easeInOut",
            }),
          );
        tween({ alpha: 0.5 }, 4600 + rng.int(0, 1400));
        // A slow sway; the stretch keeps both side edges off screen.
        tween(
          { x: -24, scaleX: aurora.scaleX * 1.04, scaleY: aurora.scaleY * 1.06 },
          9000 + rng.int(0, 2000),
        );
      }
    }
    for (const band of BANDS) {
      const img =
        band.id === "ground"
          ? add("ground", PAINTED_GROUND_Y, 0, 1, band.depth)
          : add(band.id as PaintedLayer, band.top + band.height, 1, band.sf, band.depth);
      if (!img) continue;
      // The lane's lights fall on the ground and foreground; the near layer's painting already
      // has its own light (lit windows, moonlit boughs).
      if (band.id === "ground" || band.id === "fg") this.lit.push(img);
      this.addFloat(img, band.id, rng);
    }
  }
  /** A graded copy of a painted layer, baked once into a canvas (no per-frame cost). */
  graded(key: string, layer: PaintedLayer, g: Grade) {
    const src = this.scene.textures.get(key).getSourceImage() as CanvasImageSource & {
      width: number;
      height: number;
    };
    const canvas = (w, h) => {
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      return c;
    };
    const { width: w, height: h } = src;
    const a = canvas(w, h);
    const ctx = a.getContext("2d");
    ctx.drawImage(src, 0, 0);
    // Tints mix into the paint only ("source-atop" keeps the alpha). The aurora is light on
    // black, and tinting its black would light up the whole sky.
    ctx.globalCompositeOperation = "source-atop";
    if (layer !== "aurora")
      for (const t of g.tints) {
        ctx.globalAlpha = t.amount;
        ctx.fillStyle = t.color;
        ctx.fillRect(0, 0, w, h);
      }
    if (layer === "sky" && g.sky) {
      const grad = ctx.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0, g.sky.top);
      grad.addColorStop(1, g.sky.bottom);
      ctx.globalAlpha = g.sky.amount;
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
    }
    let out = a;
    if (g.saturation !== 1 || g.brightness !== 1) {
      out = canvas(w, h);
      const octx = out.getContext("2d");
      octx.filter = `saturate(${g.saturation}) brightness(${g.brightness})`;
      octx.drawImage(a, 0, 0);
    }
    return this.addTexture(`bd-${layer}`, out);
  }
  addSky(rng, night) {
    const { palette: p, spec } = this;
    const canvas = document.createElement("canvas");
    canvas.width = VIEW_W;
    canvas.height = 720;
    const ctx = canvas.getContext("2d");
    const under = isUnderground(spec.world, spec.location);
    const grad = ctx.createLinearGradient(0, 0, 0, 576);
    grad.addColorStop(0, under ? darken(p.skyTop, 0.3) : p.skyTop);
    grad.addColorStop(1, under ? p.skyBottom : p.skyBottom);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, VIEW_W, 720);
    if (!under && (night || spec.dimension?.visuals.stars))
      for (let i = 0; i < 220; i++) {
        ctx.fillStyle = `rgba(255,255,255,${0.25 + rng.next() * 0.7})`;
        const s = rng.chance(0.08) ? 2 : 1;
        ctx.fillRect(rng.int(0, VIEW_W), rng.int(0, 720 * 0.55), s, s);
      }
    if (!under) {
      const cx = rng.int(VIEW_W * 0.55, VIEW_W * 0.85);
      const cy = night
        ? rng.int(80, 160)
        : spec.time === "dawn" || spec.time === "dusk"
          ? rng.int(300, 380)
          : rng.int(90, 170);
      const r = night ? 28 : 44;
      const glow = ctx.createRadialGradient(cx, cy, r * 0.5, cx, cy, r * 5);
      glow.addColorStop(0, hexA(p.light, night ? 0.35 : 0.55));
      glow.addColorStop(1, hexA(p.light, 0));
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, VIEW_W, 720);
      ctx.fillStyle = night ? "#eef3ff" : lighten(p.light, 0.5);
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
      if (night) {
        ctx.fillStyle = hexA(p.skyTop, 0.9);
        ctx.beginPath();
        ctx.arc(cx + r * 0.45, cy - r * 0.2, r * 0.9, 0, Math.PI * 2);
        ctx.fill();
      }
      if (!night) {
        ctx.fillStyle = hexA(lighten(p.skyBottom, 0.5), 0.45);
        for (let i = 0; i < 7; i++) {
          const x = rng.int(-100, VIEW_W),
            y = rng.int(60, 300),
            w = rng.int(120, 280);
          for (let k = 0; k < 4; k++) {
            ctx.beginPath();
            ctx.ellipse(
              x + k * w * 0.22,
              y + (k % 2) * 6,
              w * 0.22,
              18 + rng.int(0, 12),
              0,
              0,
              Math.PI * 2,
            );
            ctx.fill();
          }
        }
      }
      if ((spec.world.id === "frostmarch" && night) || spec.dimension?.visuals.aurora) {
        const col = spec.dimension?.visuals.aurora ?? p.accent;
        for (let band = 0; band < 3; band++) {
          ctx.strokeStyle = hexA(col, 0.18);
          ctx.lineWidth = 26 - band * 6;
          ctx.beginPath();
          for (let x = 0; x <= VIEW_W; x += 20)
            ctx.lineTo(x, 120 + band * 26 + Math.sin(x / 140 + band) * 30);
          ctx.stroke();
        }
      }
    }
    const key = this.addTexture("bd-sky", canvas);
    this.images.push(
      this.scene.add.image(0, 0, key).setOrigin(0, 0).setScrollFactor(0).setDepth(-100),
    );
  }
  paintGround(ctx, w, h, kind, rng) {
    const p = this.palette;
    const top = 18;
    const grad = ctx.createLinearGradient(0, top, 0, h);
    grad.addColorStop(0, mix(p.ground, p.fog, 0.35));
    grad.addColorStop(0.45, p.ground);
    grad.addColorStop(1, p.groundDark);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let x = 0; x <= w; x += 16) ctx.lineTo(x, top + Math.sin(x / 90) * 3 + rng.next() * 3);
    ctx.lineTo(w, h);
    ctx.fill();
    const N = 9;
    for (let i = 1; i < N; i++) {
      const y = top + (h - top) * Math.pow(i / N, 1.7);
      ctx.strokeStyle = hexA(darken(p.ground, 0.25), 0.18 + i * 0.015);
      ctx.lineWidth = 1 + i * 0.35;
      ctx.beginPath();
      for (let x = 0; x <= w; x += 24)
        ctx.lineTo(x, y + Math.sin(x / (70 + i * 9) + i) * (1 + i * 0.5));
      ctx.stroke();
    }
    const detail = (y) => 0.4 + 0.9 * ((y - top) / (h - top));
    const count = Math.round(w / 9);
    for (let i = 0; i < count; i++) {
      const y = 22 + Math.pow(rng.next(), 0.8) * (h - top - 6);
      const x = rng.next() * w;
      const s = detail(y);
      switch (kind) {
        case "grass":
        case "moss":
          ctx.strokeStyle = hexA(
            rng.chance(0.5) ? lighten(p.ground, 0.2) : darken(p.ground, 0.2),
            0.7,
          );
          ctx.lineWidth = 1.5 * s;
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x - 2 * s, y - 7 * s);
          ctx.moveTo(x, y);
          ctx.lineTo(x + 2 * s, y - 6 * s);
          ctx.stroke();
          break;
        case "stone":
        case "cobble":
        case "cavern":
        case "ash":
          ctx.fillStyle = hexA(
            rng.chance(0.5) ? lighten(p.ground, 0.15) : darken(p.ground, 0.25),
            0.55,
          );
          ctx.beginPath();
          ctx.ellipse(
            x,
            y,
            (kind === "cobble" ? 9 : 5) * s,
            (kind === "cobble" ? 4 : 2.5) * s,
            0,
            0,
            Math.PI * 2,
          );
          ctx.fill();
          break;
        case "sand":
        case "snow":
        case "cloud":
          ctx.strokeStyle = hexA(lighten(p.ground, 0.3), kind === "snow" ? 0.6 : 0.35);
          ctx.lineWidth = 1.2 * s;
          ctx.beginPath();
          ctx.moveTo(x - 10 * s, y);
          ctx.quadraticCurveTo(x, y - 3 * s, x + 10 * s, y);
          ctx.stroke();
          break;
        case "deck":
          ctx.strokeStyle = hexA(darken(p.ground, 0.3), 0.4);
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x + 30 * s, y);
          ctx.stroke();
      }
    }
    const sh = ctx.createLinearGradient(0, top, 0, 44);
    sh.addColorStop(0, hexA(darken(p.ground, 0.5), 0.35));
    sh.addColorStop(1, hexA(darken(p.ground, 0.5), 0));
    ctx.fillStyle = sh;
    ctx.fillRect(0, top, w, 26);
  }
  paintForeground(ctx, w, h, kind, rng) {
    const col = darken(this.palette.groundDark, 0.45);
    ctx.fillStyle = col;
    ctx.strokeStyle = col;
    ctx.lineCap = "round";
    let x = rng.int(0, 80);
    while (x < w) {
      if (rng.chance(0.55))
        switch (kind) {
          case "grass":
          case "reeds":
            for (let b = 0; b < rng.int(6, 14); b++) {
              const bx = x + rng.int(-24, 24);
              const bh = rng.int(30, kind === "reeds" ? 100 : 70);
              ctx.lineWidth = rng.int(3, 6);
              ctx.beginPath();
              ctx.moveTo(bx, h + 4);
              ctx.quadraticCurveTo(
                bx + rng.int(-10, 10),
                h - bh * 0.6,
                bx + rng.int(-24, 24),
                h - bh,
              );
              ctx.stroke();
            }
            break;
          case "roots":
            ctx.lineWidth = rng.int(8, 16);
            ctx.beginPath();
            ctx.moveTo(x - 60, h + 6);
            ctx.bezierCurveTo(x - 20, h - 50, x + 30, h - 10, x + 80, h - rng.int(30, 70));
            ctx.stroke();
            break;
          default:
            for (let r = 0; r < rng.int(2, 5); r++) {
              const rw = rng.int(18, 50),
                rh = rng.int(10, 34);
              ctx.beginPath();
              ctx.ellipse(x + rng.int(-30, 30), h - rh * 0.4, rw, rh, 0, Math.PI, 0);
              ctx.fill();
            }
        }
      x += rng.int(90, 260);
    }
  }
  addTexture(prefix, canvas) {
    const key = `${prefix}-${Math.random().toString(36).slice(2, 8)}`;
    this.scene.textures.addCanvas(key, canvas);
    this.keys.push(key);
    return key;
  }
  /** Images that sit on the lane plane and can receive lights. */
  litImages() {
    return this.lit;
  }
  destroy() {
    for (const t of this.floatTweens) t.stop();
    for (const img of this.images) img.destroy();
    for (const k of this.keys) if (this.scene.textures.exists(k)) this.scene.textures.remove(k);
    this.images.length = 0;
    this.lit = [];
    this.floatTweens = [];
    this.keys = [];
  }
}
function hexA(hex, a) {
  const n = hexToInt(hex);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

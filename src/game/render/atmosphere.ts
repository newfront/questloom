import Phaser from "phaser";
import { bandWidth } from "./backdrop";
import { hexToInt, lighten, mix } from "./palette";

/**
 * Environment controls: weather particles at several parallax depths, drifting fog, a
 * vignette, and Phaser 4 lighting for dusk, night and dark dimensions.
 */
function makeTexture(scene, key, w, h, draw) {
  if (scene.textures.exists(key)) return;
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  draw(c.getContext("2d"));
  scene.textures.addCanvas(key, c);
}
/** White particle textures, tinted per world at emit time. */
function ensureParticleTextures(scene) {
  makeTexture(scene, "p-dot", 16, 16, (ctx) => {
    const g = ctx.createRadialGradient(8, 8, 0, 8, 8, 8);
    g.addColorStop(0, "rgba(255,255,255,1)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 16, 16);
  });
  makeTexture(scene, "p-streak", 3, 26, (ctx) => {
    const g = ctx.createLinearGradient(0, 0, 0, 26);
    g.addColorStop(0, "rgba(255,255,255,0)");
    g.addColorStop(1, "rgba(255,255,255,0.9)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 3, 26);
  });
  makeTexture(scene, "p-flake", 8, 8, (ctx) => {
    ctx.fillStyle = "#fff";
    ctx.beginPath();
    ctx.arc(4, 4, 3, 0, Math.PI * 2);
    ctx.fill();
  });
  makeTexture(scene, "p-leaf", 14, 8, (ctx) => {
    ctx.fillStyle = "#fff";
    ctx.beginPath();
    ctx.ellipse(7, 4, 6, 3, 0.4, 0, Math.PI * 2);
    ctx.fill();
  });
  makeTexture(scene, "p-bubble", 14, 14, (ctx) => {
    ctx.strokeStyle = "rgba(255,255,255,0.9)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(7, 7, 5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "rgba(255,255,255,0.8)";
    ctx.fillRect(4, 4, 2, 2);
  });
  makeTexture(scene, "p-spark", 10, 10, (ctx) => {
    ctx.fillStyle = "#fff";
    ctx.beginPath();
    ctx.moveTo(5, 0);
    ctx.lineTo(6, 4);
    ctx.lineTo(10, 5);
    ctx.lineTo(6, 6);
    ctx.lineTo(5, 10);
    ctx.lineTo(4, 6);
    ctx.lineTo(0, 5);
    ctx.lineTo(4, 4);
    ctx.closePath();
    ctx.fill();
  });
  makeTexture(scene, "fog-band", 256, 128, (ctx) => {
    const g = ctx.createLinearGradient(0, 0, 0, 128);
    g.addColorStop(0, "rgba(255,255,255,0)");
    g.addColorStop(0.5, "rgba(255,255,255,0.8)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 128);
  });
}
const RECIPES = {
  rain: {
    tex: "p-streak",
    tint: (p) => hexToInt(lighten(p.fog, 0.4)),
    speedX: [-90, -60],
    speedY: [700, 900],
    lifespan: 1300,
    layers: [
      { sf: 0.4, depth: -35, scale: [0.6, 0.6], alpha: [0.25, 0.25], quantity: 2, frequency: 30 },
      { sf: 1.1, depth: 4000, scale: [1, 1], alpha: [0.45, 0.45], quantity: 2, frequency: 40 },
    ],
  },
  snow: {
    tex: "p-flake",
    tint: () => 0xffffff,
    speedX: [-30, 20],
    speedY: [40, 90],
    lifespan: 9000,
    layers: [
      { sf: 0.3, depth: -35, scale: [0.5, 0.5], alpha: [0.6, 0.6], quantity: 1, frequency: 70 },
      { sf: 1.15, depth: 4000, scale: [1.1, 1.1], alpha: [0.9, 0.9], quantity: 1, frequency: 140 },
    ],
  },
  embers: {
    tex: "p-dot",
    tint: (p) => hexToInt(p.accent),
    blend: Phaser.BlendModes.ADD,
    speedX: [-20, 30],
    speedY: [-80, -30],
    lifespan: 4000,
    fromBottom: true,
    layers: [
      { sf: 0.5, depth: -25, scale: [0.35, 0.05], alpha: [0.8, 0], quantity: 1, frequency: 120 },
      { sf: 1.1, depth: 4000, scale: [0.6, 0.1], alpha: [1, 0], quantity: 1, frequency: 200 },
    ],
  },
  ash: {
    tex: "p-flake",
    tint: () => 0x9a9590,
    speedX: [-25, 10],
    speedY: [25, 60],
    lifespan: 9000,
    layers: [
      { sf: 0.4, depth: -35, scale: [0.5, 0.5], alpha: [0.5, 0.5], quantity: 1, frequency: 90 },
      { sf: 1.1, depth: 4000, scale: [0.9, 0.9], alpha: [0.7, 0.7], quantity: 1, frequency: 180 },
    ],
  },
  spores: {
    tex: "p-dot",
    tint: (p) => hexToInt(p.accent),
    blend: Phaser.BlendModes.ADD,
    speedX: [-10, 10],
    speedY: [-20, -5],
    lifespan: 7000,
    layers: [
      { sf: 0.5, depth: -25, scale: [0.4, 0.2], alpha: [0.7, 0], quantity: 1, frequency: 160 },
      { sf: 1.05, depth: 4000, scale: [0.6, 0.3], alpha: [0.8, 0], quantity: 1, frequency: 260 },
    ],
  },
  leaves: {
    tex: "p-leaf",
    tint: (p) => hexToInt(p.accent),
    speedX: [40, 110],
    speedY: [30, 70],
    lifespan: 9000,
    rotate: true,
    layers: [
      { sf: 0.6, depth: -25, scale: [0.6, 0.6], alpha: [0.7, 0.7], quantity: 1, frequency: 600 },
      { sf: 1.2, depth: 4000, scale: [1.1, 1.1], alpha: [0.9, 0.9], quantity: 1, frequency: 900 },
    ],
  },
  motes: {
    tex: "p-dot",
    tint: (p) => hexToInt(lighten(p.light, 0.3)),
    blend: Phaser.BlendModes.ADD,
    speedX: [-8, 12],
    speedY: [-10, 8],
    lifespan: 6000,
    layers: [
      { sf: 0.6, depth: -25, scale: [0.25, 0.05], alpha: [0.6, 0], quantity: 1, frequency: 220 },
    ],
  },
  bubbles: {
    tex: "p-bubble",
    tint: () => 0xd8fbff,
    speedX: [-8, 8],
    speedY: [-70, -30],
    lifespan: 7000,
    fromBottom: true,
    layers: [
      { sf: 0.5, depth: -25, scale: [0.6, 0.6], alpha: [0.6, 0.2], quantity: 1, frequency: 200 },
      { sf: 1.1, depth: 4000, scale: [1.2, 1.2], alpha: [0.7, 0.2], quantity: 1, frequency: 420 },
    ],
  },
  sparks: {
    tex: "p-spark",
    tint: (p) => hexToInt(p.accent),
    blend: Phaser.BlendModes.ADD,
    speedX: [-30, 30],
    speedY: [-40, 20],
    lifespan: 2500,
    layers: [
      { sf: 0.7, depth: -25, scale: [0.8, 0.1], alpha: [1, 0], quantity: 1, frequency: 240 },
    ],
  },
  dust: {
    tex: "p-dot",
    tint: (p) => hexToInt(lighten(p.ground, 0.3)),
    speedX: [60, 140],
    speedY: [-6, 6],
    lifespan: 6000,
    layers: [
      { sf: 0.6, depth: -25, scale: [0.5, 0.3], alpha: [0.35, 0], quantity: 1, frequency: 120 },
      { sf: 1.1, depth: 4000, scale: [0.9, 0.4], alpha: [0.4, 0], quantity: 1, frequency: 200 },
    ],
  },
  petals: {
    tex: "p-leaf",
    tint: () => 0xffc6e8,
    speedX: [20, 70],
    speedY: [20, 50],
    lifespan: 9000,
    rotate: true,
    layers: [
      { sf: 0.6, depth: -25, scale: [0.5, 0.5], alpha: [0.8, 0.8], quantity: 1, frequency: 420 },
      { sf: 1.2, depth: 4000, scale: [0.9, 0.9], alpha: [0.9, 0.9], quantity: 1, frequency: 700 },
    ],
  },
  stars: {
    tex: "p-spark",
    tint: () => 0xffffff,
    blend: Phaser.BlendModes.ADD,
    speedX: [-4, 4],
    speedY: [-4, 4],
    lifespan: 5000,
    layers: [{ sf: 0.2, depth: -45, scale: [0.6, 0], alpha: [1, 0], quantity: 1, frequency: 160 }],
  },
  fireflies: {
    tex: "p-dot",
    tint: () => 0xfff4a0,
    blend: Phaser.BlendModes.ADD,
    speedX: [-15, 15],
    speedY: [-15, 10],
    lifespan: 5000,
    layers: [
      { sf: 0.8, depth: -22, scale: [0.35, 0.1], alpha: [0.9, 0], quantity: 1, frequency: 260 },
    ],
  },
  // Painted night skies (painted.ts PAINTED_MOODS): stars that fade in and out (`pulse`) where
  // they are.
  twinkle: {
    tex: "p-spark",
    tint: () => 0xf4f8ff,
    blend: Phaser.BlendModes.ADD,
    speedX: [0, 0],
    speedY: [0, 0],
    lifespan: 2600,
    y: [14, 300],
    pulse: true,
    layers: [{ sf: 0, depth: -98, scale: [0.55, 0.3], alpha: [1, 0], quantity: 1, frequency: 240 }],
  },
  wisps: {
    tex: "p-dot",
    tint: (p) => hexToInt(lighten(p.fog, 0.4)),
    blend: Phaser.BlendModes.ADD,
    speedX: [10, 30],
    speedY: [-6, 6],
    lifespan: 8000,
    layers: [
      { sf: 0.8, depth: -22, scale: [1.8, 2.6], alpha: [0.22, 0], quantity: 1, frequency: 500 },
    ],
  },
};
/**
 * Phaser lights a pixel as color × (ambient + Σ light × intensity × falloff), uncapped. Past 1 the
 * colors clip toward white and dark outlines lift to grey, so art looks washed out instead of lit.
 * Lights therefore share the headroom the ambient leaves: at a light's center, a surface is at most
 * this much brighter than its own color.
 */
const PEAK = 1.15;
/** Relative luminance (0–1) and brightest channel (0–1) of a hex color. */
function luma(hex) {
  const n = hexToInt(hex);
  return (0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
}
function peakChannel(hex) {
  const n = hexToInt(hex);
  return Math.max((n >> 16) & 255, (n >> 8) & 255, n & 255, 1) / 255;
}
export class Atmosphere {
  scene;
  palette;
  spec;
  objects = [];
  lightsOn = false;
  partyLight;
  /** What the lights may add on top of the ambient (PEAK minus the ambient's luminance). */
  headroom = 0;
  constructor(scene, palette, spec) {
    this.scene = scene;
    this.palette = palette;
    this.spec = spec;
  }
  build() {
    ensureParticleTextures(this.scene);
    const { scene, palette: p, spec } = this;
    // Effect switches (the backdrop viewer's): every effect is on unless switched off.
    const fx = spec.fx ?? {};
    const kinds = fx.weather === false ? [] : [...new Set<string>(spec.particles)].slice(0, 3);
    for (const kind of kinds) {
      const r = RECIPES[kind];
      if (!r) continue;
      for (const layer of r.layers) {
        const w = bandWidth(layer.sf, spec.worldWidth);
        const y = r.y ?? (r.fromBottom ? [720 * 0.55, 720] : [-40, 144]);
        const emitter = scene.add.particles(0, 0, r.tex, {
          x: { min: -60, max: w + 60 },
          y: { min: y[0], max: y[1] },
          speedX: { min: r.speedX[0], max: r.speedX[1] },
          speedY: { min: r.speedY[0], max: r.speedY[1] },
          lifespan: r.lifespan,
          scale: { start: layer.scale[0], end: layer.scale[1] },
          alpha: r.pulse
            ? { values: [0, layer.alpha[0], 0] }
            : { start: layer.alpha[0], end: layer.alpha[1] },
          rotate: r.rotate ? { min: 0, max: 360 } : 0,
          quantity: layer.quantity,
          frequency: layer.frequency,
          tint: r.tint(p),
          blendMode: r.blend ?? Phaser.BlendModes.NORMAL,
        });
        emitter.setScrollFactor(layer.sf, 0).setDepth(layer.depth);
        emitter.fastForward(Math.min(4000, r.lifespan));
        this.objects.push(emitter);
      }
    }
    const fogAlpha = Math.min(0.5, 0.06 + spec.fogDensity * 0.6);
    for (let i = 0; i < (fx.fog === false ? 0 : 3); i++) {
      const fog = scene.add
        .image(-200 + i * 600, 470 + i * 40, "fog-band")
        .setOrigin(0, 0.5)
        .setDisplaySize(1400, 120 + i * 30)
        .setTint(hexToInt(spec.fog))
        .setAlpha(fogAlpha * (0.6 + i * 0.2))
        .setScrollFactor(0.5 + i * 0.25, 0)
        .setDepth(-28 + i * 10);
      scene.tweens.add({
        targets: fog,
        x: fog.x + 260,
        duration: 16000 + i * 5000,
        yoyo: true,
        repeat: -1,
        ease: "Sine.easeInOut",
      });
      this.objects.push(fog);
    }
    const cam = scene.cameras.main;
    cam.filters.external.clear();
    if (fx.vignette !== false)
      cam.filters.external.addVignette(
        0.5,
        0.5,
        spec.dark ? 0.9 : 1.1,
        spec.dark ? (spec.vignette ?? 0.45) : 0.18,
      );
    if (spec.dark && fx.lights !== false) {
      const ambient = spec.ambient ?? mix(lighten(p.skyBottom, 0.35), "#6a6c88", 0.5);
      scene.lights.enable();
      scene.lights.setAmbientColor(hexToInt(ambient));
      this.headroom = Math.max(0.15, PEAK - luma(ambient));
      // Held high (z), so its light spreads evenly over the whole party rather than a hot spot.
      this.partyLight = scene.lights.addLight(
        200,
        600,
        620,
        hexToInt(p.light),
        this.headroom / peakChannel(p.light),
        320,
      );
      this.lightsOn = true;
    } else scene.lights.disable();
  }
  get dark() {
    return this.lightsOn;
  }
  /** Small accent lights (crystals, windows, braziers) along the lane, at `share` of the headroom. */
  addAccentLights(xs, share = 0.9) {
    if (!this.lightsOn) return;
    const { accent } = this.palette;
    const intensity = (this.headroom * share) / peakChannel(accent);
    for (const x of xs) this.scene.lights.addLight(x, 560, 260, hexToInt(accent), intensity, 90);
  }
  destroy() {
    for (const o of this.objects) o.destroy();
    this.objects = [];
    for (const l of this.scene.lights.lights.slice()) this.scene.lights.removeLight(l);
    this.partyLight = undefined;
    if (this.lightsOn) this.scene.lights.disable();
    this.lightsOn = false;
    this.headroom = 0;
  }
}

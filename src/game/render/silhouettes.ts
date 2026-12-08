import { darken, lighten, mix } from "./palette";

/** Smooth 1D value noise sampled from a seeded lattice. */
function noise1d(rng, points) {
  const vals = Array.from({ length: points + 3 }, () => rng.next());
  return (t) => {
    const x = t * points;
    const i = Math.floor(x);
    const f = x - i;
    const s = f * f * (3 - 2 * f);
    return vals[i] * (1 - s) + vals[i + 1] * s;
  };
}
function ridge(ctx, w, o, heightAt, fill) {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.moveTo(0, o.baseY + 40);
  for (let x = 0; x <= w; x += 6) ctx.lineTo(x, o.baseY - heightAt(x));
  ctx.lineTo(w, o.baseY + 40);
  ctx.closePath();
  ctx.fill();
}
const peaks = (ctx, w, rng, o) => {
  const n1 = noise1d(rng, Math.max(4, Math.round(w / 260)));
  const n2 = noise1d(rng, Math.max(8, Math.round(w / 90)));
  const h = (x) => o.height * (0.35 + 0.55 * Math.pow(n1(x / w), 1.6) + 0.12 * n2(x / w));
  ridge(ctx, w, o, h, o.color);
  ctx.strokeStyle = o.highlight;
  ctx.lineWidth = 3;
  ctx.globalAlpha = 0.55;
  ctx.beginPath();
  for (let x = 6; x <= w; x += 6) {
    const y0 = o.baseY - h(x - 6),
      y1 = o.baseY - h(x);
    if (y1 < y0 && y1 < o.baseY - o.height * 0.6) {
      ctx.moveTo(x - 6, y0);
      ctx.lineTo(x, y1);
    }
  }
  ctx.stroke();
  ctx.globalAlpha = 1;
};
const hills = (ctx, w, rng, o) => {
  const n = noise1d(rng, Math.max(3, Math.round(w / 420)));
  const n2 = noise1d(rng, Math.max(6, Math.round(w / 160)));
  ridge(ctx, w, o, (x) => o.height * (0.25 + 0.45 * n(x / w) + 0.08 * n2(x / w)), o.color);
  ridge(
    ctx,
    w,
    { ...o, baseY: o.baseY + o.height * 0.12 },
    (x) => o.height * (0.15 + 0.3 * n2(x / w + 0.3)),
    darken(o.color, 0.08),
  );
};
const dunes = (ctx, w, rng, o) => {
  const ph = [rng.next() * 6, rng.next() * 6, rng.next() * 6];
  const h = (x) =>
    o.height *
    (0.3 +
      0.18 * Math.sin(x / 210 + ph[0]) +
      0.1 * Math.sin(x / 97 + ph[1]) +
      0.05 * Math.sin(x / 41 + ph[2]));
  ridge(ctx, w, o, h, o.color);
  ctx.strokeStyle = o.highlight;
  ctx.lineWidth = 2;
  ctx.globalAlpha = 0.6;
  ctx.beginPath();
  for (let x = 0; x <= w; x += 6) ctx.lineTo(x, o.baseY - h(x) + 2);
  ctx.stroke();
  ctx.globalAlpha = 1;
};
const mesas = (ctx, w, rng, o) => {
  ctx.fillStyle = o.color;
  let x = -rng.int(0, 120);
  while (x < w) {
    const mw = rng.int(140, 360);
    const mh = o.height * (0.35 + rng.next() * 0.5);
    const slope = rng.int(20, 60);
    ctx.beginPath();
    ctx.moveTo(x, o.baseY + 40);
    ctx.lineTo(x + slope, o.baseY - mh);
    ctx.lineTo(x + mw - slope, o.baseY - mh);
    ctx.lineTo(x + mw, o.baseY + 40);
    ctx.fill();
    ctx.fillStyle = o.highlight;
    ctx.globalAlpha = 0.35;
    ctx.fillRect(x + slope, o.baseY - mh, mw - slope * 2, 5);
    ctx.globalAlpha = 1;
    ctx.fillStyle = o.color;
    x += mw + rng.int(30, 220);
  }
};
const spires = (ctx, w, rng, o) => {
  let x = rng.int(0, 80);
  while (x < w) {
    const cluster = rng.int(1, 4);
    for (let i = 0; i < cluster; i++) {
      const sw = rng.int(18, 46);
      const sh = o.height * (0.4 + rng.next() * 0.55);
      const sx = x + i * rng.int(18, 40);
      ctx.fillStyle = o.color;
      ctx.fillRect(sx, o.baseY - sh, sw, sh + 40);
      ctx.beginPath();
      ctx.moveTo(sx - 4, o.baseY - sh);
      ctx.lineTo(sx + sw / 2, o.baseY - sh - sw * 1.6);
      ctx.lineTo(sx + sw + 4, o.baseY - sh);
      ctx.fill();
      if (o.night && rng.chance(0.7)) {
        ctx.fillStyle = o.accent;
        ctx.fillRect(sx + sw / 2 - 3, o.baseY - sh + rng.int(12, 40), 6, 10);
      }
    }
    x += rng.int(90, 260);
  }
};
const glaciers = (ctx, w, rng, o) => {
  const n = noise1d(rng, Math.max(6, Math.round(w / 140)));
  const h = (x) => o.height * (0.3 + 0.55 * Math.abs(n(x / w) - 0.5) * 2);
  ridge(ctx, w, o, h, o.color);
  ctx.fillStyle = lighten(o.color, 0.45);
  ctx.globalAlpha = 0.5;
  ctx.beginPath();
  ctx.moveTo(0, o.baseY - h(0));
  for (let x = 0; x <= w; x += 6) ctx.lineTo(x, o.baseY - h(x));
  for (let x = w; x >= 0; x -= 6) ctx.lineTo(x, o.baseY - h(x) + 14);
  ctx.fill();
  ctx.globalAlpha = 1;
};
const skyline = (ctx, w, rng, o) => {
  let x = -10;
  while (x < w) {
    const bw = rng.int(40, 110);
    const bh = o.height * (0.25 + rng.next() * 0.6);
    ctx.fillStyle = mix(o.color, "#000000", rng.next() * 0.12);
    ctx.fillRect(x, o.baseY - bh, bw, bh + 40);
    const roof = rng.int(0, 3);
    ctx.beginPath();
    if (roof === 0) {
      ctx.moveTo(x - 3, o.baseY - bh);
      ctx.lineTo(x + bw / 2, o.baseY - bh - bw * 0.5);
      ctx.lineTo(x + bw + 3, o.baseY - bh);
    } else if (roof === 1) ctx.arc(x + bw / 2, o.baseY - bh, bw / 2, Math.PI, 0);
    ctx.fill();
    ctx.fillStyle = o.night ? o.accent : lighten(o.color, 0.25);
    ctx.globalAlpha = o.night ? 0.9 : 0.4;
    for (let wy = o.baseY - bh + 12; wy < o.baseY - 10; wy += 22)
      for (let wx = x + 8; wx < x + bw - 10; wx += 18)
        if (rng.chance(o.night ? 0.35 : 0.5)) ctx.fillRect(wx, wy, 7, 10);
    ctx.globalAlpha = 1;
    x += bw + rng.int(0, 16);
  }
};
function tree(ctx, x, y, s, rng, o) {
  ctx.fillStyle = darken(o.color, 0.25);
  ctx.fillRect(x - s * 0.06, y - s * 0.5, s * 0.12, s * 0.55);
  ctx.fillStyle = o.color;
  for (let i = 0; i < 4; i++) {
    ctx.beginPath();
    ctx.arc(
      x + (rng.next() - 0.5) * s * 0.5,
      y - s * (0.55 + rng.next() * 0.35),
      s * (0.22 + rng.next() * 0.12),
      0,
      Math.PI * 2,
    );
    ctx.fill();
  }
  ctx.fillStyle = o.highlight;
  ctx.globalAlpha = 0.25;
  ctx.beginPath();
  ctx.arc(x + s * 0.12, y - s * 0.85, s * 0.14, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;
}
const canopy = (ctx, w, rng, o) => {
  const sp = o.sparse ?? 1;
  for (let x = -20; x < w + 40; x += rng.int(40, 110) * sp) {
    if (sp > 1 && rng.chance(0.35)) {
      x += rng.int(80, 220);
      continue;
    }
    tree(ctx, x, o.baseY + 10, o.height * (0.5 + rng.next() * 0.5), rng, o);
  }
};
const pines = (ctx, w, rng, o) => {
  const sp = o.sparse ?? 1;
  for (let x = -10; x < w + 20; x += rng.int(26, 80) * sp) {
    const s = o.height * (0.35 + rng.next() * 0.6);
    ctx.fillStyle = darken(o.color, 0.2);
    ctx.fillRect(x - s * 0.03, o.baseY - s * 0.15, s * 0.06, s * 0.2);
    ctx.fillStyle = o.color;
    for (let t = 0; t < 4; t++) {
      const ty = o.baseY - s * 0.12 - t * s * 0.22;
      const tw = s * (0.32 - t * 0.06);
      ctx.beginPath();
      ctx.moveTo(x - tw, ty);
      ctx.lineTo(x, ty - s * 0.36);
      ctx.lineTo(x + tw, ty);
      ctx.fill();
    }
    if (o.highlight) {
      ctx.strokeStyle = o.highlight;
      ctx.globalAlpha = 0.35;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x, o.baseY - s * 0.9);
      ctx.lineTo(x + s * 0.2, o.baseY - s * 0.5);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
  }
};
function branch(ctx, x, y, len, angle, depth, rng) {
  if (depth <= 0 || len < 4) return;
  const x2 = x + Math.cos(angle) * len;
  const y2 = y + Math.sin(angle) * len;
  ctx.lineWidth = Math.max(1, depth * 1.6);
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  const n = rng.int(2, 3);
  for (let i = 0; i < n; i++)
    branch(
      ctx,
      x2,
      y2,
      len * (0.6 + rng.next() * 0.2),
      angle + (rng.next() - 0.5) * 1.3,
      depth - 1,
      rng,
    );
}
const deadTrees = (ctx, w, rng, o) => {
  ctx.strokeStyle = o.color;
  ctx.lineCap = "round";
  for (let x = rng.int(0, 60); x < w; x += rng.int(60, 180) * (o.sparse ?? 1))
    branch(
      ctx,
      x,
      o.baseY + 10,
      o.height * (0.22 + rng.next() * 0.2),
      -Math.PI / 2 + (rng.next() - 0.5) * 0.3,
      5,
      rng,
    );
};
const ruins = (ctx, w, rng, o) => {
  let x = rng.int(0, 100);
  while (x < w) {
    const kind = rng.int(0, 2);
    ctx.fillStyle = o.color;
    if (kind === 0)
      for (let i = 0; i < rng.int(2, 4); i++) {
        const ch = o.height * (0.25 + rng.next() * 0.5);
        const cx = x + i * 46;
        ctx.fillRect(cx, o.baseY - ch, 26, ch + 40);
        ctx.fillRect(cx - 5, o.baseY - ch - 8, 36, 10);
        ctx.beginPath();
        ctx.moveTo(cx, o.baseY - ch);
        ctx.lineTo(cx + 13, o.baseY - ch - rng.int(4, 16));
        ctx.lineTo(cx + 26, o.baseY - ch);
        ctx.fill();
      }
    else if (kind === 1) {
      const aw = rng.int(90, 150);
      const ah = o.height * (0.4 + rng.next() * 0.35);
      ctx.fillRect(x, o.baseY - ah, 22, ah + 40);
      ctx.fillRect(x + aw - 22, o.baseY - (ah * rng.int(6, 10)) / 10, 22, ah + 40);
      ctx.lineWidth = 20;
      ctx.strokeStyle = o.color;
      ctx.beginPath();
      ctx.arc(x + aw / 2, o.baseY - ah, aw / 2 - 11, Math.PI, Math.PI * 1.8);
      ctx.stroke();
    } else {
      const ww = rng.int(120, 240);
      ctx.beginPath();
      ctx.moveTo(x, o.baseY + 40);
      let wx = x;
      ctx.lineTo(wx, o.baseY - o.height * 0.3);
      while (wx < x + ww) {
        wx += rng.int(10, 26);
        ctx.lineTo(wx, o.baseY - o.height * (0.1 + rng.next() * 0.35));
      }
      ctx.lineTo(wx, o.baseY + 40);
      ctx.fill();
    }
    x += rng.int(160, 340);
  }
};
const crystals = (ctx, w, rng, o) => {
  for (let x = rng.int(0, 60); x < w; x += rng.int(50, 160) * (o.sparse ?? 1)) {
    const n = rng.int(2, 5);
    for (let i = 0; i < n; i++) {
      const ch = o.height * (0.15 + rng.next() * 0.5);
      const cw = ch * (0.18 + rng.next() * 0.1);
      const cx = x + (rng.next() - 0.5) * 50;
      const lean = (rng.next() - 0.5) * 0.5;
      ctx.fillStyle = i % 2 ? o.color : mix(o.color, o.accent, 0.35);
      ctx.beginPath();
      ctx.moveTo(cx - cw / 2, o.baseY + 10);
      ctx.lineTo(cx - cw / 2 + lean * ch, o.baseY - ch * 0.85);
      ctx.lineTo(cx + lean * ch, o.baseY - ch);
      ctx.lineTo(cx + cw / 2 + lean * ch, o.baseY - ch * 0.85);
      ctx.lineTo(cx + cw / 2, o.baseY + 10);
      ctx.fill();
      ctx.fillStyle = o.accent;
      ctx.globalAlpha = 0.45;
      ctx.beginPath();
      ctx.moveTo(cx + lean * ch, o.baseY - ch);
      ctx.lineTo(cx + cw / 2 + lean * ch, o.baseY - ch * 0.85);
      ctx.lineTo(cx + cw / 2, o.baseY + 10);
      ctx.lineTo(cx + cw * 0.1, o.baseY + 10);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
  }
};
const mushrooms = (ctx, w, rng, o) => {
  for (let x = rng.int(0, 40); x < w; x += rng.int(60, 170) * (o.sparse ?? 1)) {
    const s = o.height * (0.3 + rng.next() * 0.6);
    ctx.fillStyle = darken(o.color, 0.1);
    ctx.beginPath();
    ctx.moveTo(x - s * 0.05, o.baseY + 10);
    ctx.quadraticCurveTo(x - s * 0.02, o.baseY - s * 0.5, x + s * 0.03, o.baseY - s * 0.75);
    ctx.lineTo(x + s * 0.09, o.baseY - s * 0.75);
    ctx.quadraticCurveTo(x + s * 0.06, o.baseY - s * 0.4, x + s * 0.07, o.baseY + 10);
    ctx.fill();
    ctx.fillStyle = o.color;
    ctx.beginPath();
    ctx.ellipse(x + s * 0.06, o.baseY - s * 0.78, s * 0.3, s * 0.13, 0, Math.PI, 0);
    ctx.fill();
    ctx.fillStyle = o.accent;
    ctx.globalAlpha = 0.75;
    for (let i = 0; i < 5; i++) {
      ctx.beginPath();
      ctx.arc(
        x + s * 0.06 + (rng.next() - 0.5) * s * 0.4,
        o.baseY - s * (0.8 + rng.next() * 0.06),
        s * 0.02 + 1,
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
};
const stalactites = (ctx, w, rng, o) => {
  ctx.fillStyle = o.color;
  ctx.fillRect(0, 0, w, 24);
  for (let x = -10; x < w; x += rng.int(18, 60)) {
    const len = o.height * (0.12 + rng.next() * 0.45);
    const sw = rng.int(14, 40);
    ctx.beginPath();
    ctx.moveTo(x, 20);
    ctx.lineTo(x + sw / 2, 20 + len);
    ctx.lineTo(x + sw, 20);
    ctx.fill();
  }
  for (let x = rng.int(0, 40); x < w; x += rng.int(50, 140)) {
    const len = o.height * (0.08 + rng.next() * 0.22);
    const sw = rng.int(20, 50);
    ctx.beginPath();
    ctx.moveTo(x, o.baseY + 10);
    ctx.lineTo(x + sw / 2, o.baseY - len);
    ctx.lineTo(x + sw, o.baseY + 10);
    ctx.fill();
  }
};
const coral = (ctx, w, rng, o) => {
  ctx.strokeStyle = o.color;
  ctx.lineCap = "round";
  for (let x = rng.int(0, 40); x < w; x += rng.int(50, 130)) {
    ctx.strokeStyle = rng.chance(0.3) ? mix(o.color, o.accent, 0.4) : o.color;
    branch(ctx, x, o.baseY + 10, o.height * (0.12 + rng.next() * 0.12), -Math.PI / 2, 4, rng);
  }
};
const floatingIsles = (ctx, w, rng, o) => {
  for (let x = rng.int(0, 120); x < w; x += rng.int(180, 420)) {
    const iw = rng.int(90, 240);
    const y = o.baseY - o.height * (0.3 + rng.next() * 0.6);
    const depth = iw * (0.35 + rng.next() * 0.3);
    ctx.fillStyle = darken(o.color, 0.25);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + iw, y);
    ctx.lineTo(x + iw * 0.62, y + depth);
    ctx.lineTo(x + iw * 0.45, y + depth * 1.15);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = o.color;
    ctx.beginPath();
    ctx.ellipse(x + iw / 2, y, iw / 2, 10, 0, 0, Math.PI * 2);
    ctx.fill();
    for (let t = 0; t < rng.int(1, 3); t++)
      tree(ctx, x + iw * (0.2 + rng.next() * 0.6), y + 2, rng.int(24, 46), rng, o);
  }
};
const cliffs = (ctx, w, rng, o) => {
  let x = rng.int(-30, 60);
  while (x < w) {
    const cw = rng.int(60, 160);
    const ch = o.height * (0.45 + rng.next() * 0.5);
    ctx.fillStyle = o.color;
    ctx.beginPath();
    ctx.moveTo(x, o.baseY + 40);
    ctx.lineTo(x + rng.int(0, 16), o.baseY - ch);
    ctx.lineTo(x + cw - rng.int(0, 16), o.baseY - ch * (0.9 + rng.next() * 0.1));
    ctx.lineTo(x + cw, o.baseY + 40);
    ctx.fill();
    ctx.strokeStyle = darken(o.color, 0.18);
    ctx.lineWidth = 2;
    for (let s = 0; s < 4; s++) {
      const sx = x + 10 + rng.next() * (cw - 20);
      ctx.beginPath();
      ctx.moveTo(sx, o.baseY - ch * 0.85);
      ctx.lineTo(sx + rng.int(-6, 6), o.baseY);
      ctx.stroke();
    }
    ctx.fillStyle = o.highlight;
    ctx.globalAlpha = 0.5;
    ctx.fillRect(x + 6, o.baseY - ch - 4, cw - 12, 6);
    ctx.globalAlpha = 1;
    x += cw + rng.int(40, 240);
  }
};
const waves = (ctx, w, rng, o) => {
  for (let band = 0; band < 3; band++) {
    const ph = rng.next() * 6;
    const y0 = o.baseY - o.height * (0.35 - band * 0.12);
    ctx.fillStyle = mix(o.color, "#ffffff", band * 0.06);
    ctx.beginPath();
    ctx.moveTo(0, o.baseY + 40);
    for (let x = 0; x <= w; x += 8)
      ctx.lineTo(x, y0 + Math.sin(x / (60 + band * 25) + ph) * (8 + band * 2));
    ctx.lineTo(w, o.baseY + 40);
    ctx.fill();
    ctx.strokeStyle = o.highlight;
    ctx.globalAlpha = 0.5;
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let x = 0; x <= w; x += 8)
      ctx.lineTo(x, y0 + Math.sin(x / (60 + band * 25) + ph) * (8 + band * 2));
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
};
const gears = (ctx, w, rng, o) => {
  for (let x = rng.int(0, 100); x < w; x += rng.int(150, 320)) {
    const r = o.height * (0.15 + rng.next() * 0.3);
    const cy = o.baseY - r * (0.3 + rng.next() * 0.7);
    const teeth = Math.round(r / 6);
    ctx.fillStyle = o.color;
    ctx.beginPath();
    for (let i = 0; i < teeth * 2; i++) {
      const a = (i / (teeth * 2)) * Math.PI * 2;
      const rr = i % 2 ? r : r * 1.12;
      ctx.lineTo(x + Math.cos(a) * rr, cy + Math.sin(a) * rr);
    }
    ctx.fill();
    ctx.globalCompositeOperation = "destination-out";
    ctx.beginPath();
    ctx.arc(x, cy, r * 0.35, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalCompositeOperation = "source-over";
  }
};
const bones = (ctx, w, rng, o) => {
  ctx.strokeStyle = o.color;
  ctx.lineCap = "round";
  for (let x = rng.int(0, 120); x < w; x += rng.int(220, 420)) {
    const s = o.height * (0.4 + rng.next() * 0.4);
    ctx.lineWidth = s * 0.05;
    for (let r = 0; r < 6; r++) {
      ctx.beginPath();
      ctx.arc(x + r * s * 0.12, o.baseY, s * (0.55 - r * 0.05), Math.PI * 1.05, Math.PI * 1.55);
      ctx.stroke();
    }
  }
};
const palms = (ctx, w, rng, o) => {
  for (let x = rng.int(0, 80); x < w; x += rng.int(90, 230) * (o.sparse ?? 1)) {
    const s = o.height * (0.5 + rng.next() * 0.45);
    const lean = (rng.next() - 0.3) * s * 0.3;
    ctx.strokeStyle = darken(o.color, 0.15);
    ctx.lineWidth = s * 0.04;
    ctx.beginPath();
    ctx.moveTo(x, o.baseY + 10);
    ctx.quadraticCurveTo(x + lean * 0.2, o.baseY - s * 0.5, x + lean, o.baseY - s);
    ctx.stroke();
    ctx.fillStyle = o.color;
    for (let f = 0; f < 6; f++) {
      const a = -Math.PI / 2 + (f - 2.5) * 0.55;
      ctx.beginPath();
      ctx.moveTo(x + lean, o.baseY - s);
      ctx.quadraticCurveTo(
        x + lean + Math.cos(a) * s * 0.3,
        o.baseY - s + Math.sin(a) * s * 0.2 - 10,
        x + lean + Math.cos(a) * s * 0.42,
        o.baseY - s + Math.sin(a) * s * 0.06 + 22,
      );
      ctx.quadraticCurveTo(
        x + lean + Math.cos(a) * s * 0.25,
        o.baseY - s + 4,
        x + lean,
        o.baseY - s,
      );
      ctx.fill();
    }
  }
};
export const SILHOUETTES = {
  peaks,
  hills,
  dunes,
  mesas,
  spires,
  glaciers,
  skyline,
  canopy,
  pines,
  deadTrees,
  ruins,
  crystals,
  mushrooms,
  stalactites,
  coral,
  floatingIsles,
  cliffs,
  waves,
  gears,
  bones,
  palms,
};

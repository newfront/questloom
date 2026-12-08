function hashString(input, salt = 0) {
  let h1 = 0xdeadbeef ^ salt;
  let h2 = 0x41c6ce57 ^ salt;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x9e3779b1);
    h2 = Math.imul(h2 ^ ch, 0x5f356495);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 0x85ebca6b) ^ Math.imul(h2 ^ (h2 >>> 13), 0xc2b2ae35);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 0x85ebca6b) ^ Math.imul(h1 ^ (h1 >>> 13), 0xc2b2ae35);
  return (h2 ^ h1) >>> 0;
}
function sfc32(a, b, c, d) {
  return () => {
    a >>>= 0;
    b >>>= 0;
    c >>>= 0;
    d >>>= 0;
    let t = (a + b) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    d = (d + 1) | 0;
    t = (t + d) | 0;
    c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  };
}
export function createRng(seed) {
  const s = String(seed);
  const gen = sfc32(hashString(s, 1), hashString(s, 2), hashString(s, 3), hashString(s, 4));
  for (let i = 0; i < 12; i++) gen();
  const rng = {
    seed: s,
    next: gen,
    int(min, max) {
      if (max < min) [min, max] = [max, min];
      return min + Math.floor(gen() * (max - min + 1));
    },
    pick(items) {
      if (items.length === 0) throw new Error("pick() on empty list");
      return items[Math.floor(gen() * items.length)];
    },
    weighted(items, weight) {
      if (items.length === 0) throw new Error("weighted() on empty list");
      const total = items.reduce((sum, it) => sum + Math.max(0, weight(it)), 0);
      if (total <= 0) return rng.pick(items);
      let roll = gen() * total;
      for (const it of items) {
        roll -= Math.max(0, weight(it));
        if (roll < 0) return it;
      }
      return items[items.length - 1];
    },
    shuffle(items) {
      const out = items.slice();
      for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(gen() * (i + 1));
        [out[i], out[j]] = [out[j], out[i]];
      }
      return out;
    },
    chance(p) {
      return gen() < p;
    },
    fork(label) {
      return createRng(`${s}::${label}`);
    },
  };
  return rng;
}
/** Non-deterministic seed for "roll me something new" moments. */
export function freshSeed() {
  const buf = new Uint32Array(2);
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(buf);
  else {
    buf[0] = Date.now() >>> 0;
    buf[1] = (Math.random() * 2 ** 32) >>> 0;
  }
  return `${buf[0].toString(36)}${buf[1].toString(36)}`;
}
const CODE_ADJ = [
  "AMBER",
  "ASHEN",
  "BRAVE",
  "COPPER",
  "CRIMSON",
  "DUSK",
  "EMBER",
  "FERAL",
  "FROST",
  "GILDED",
  "GLOOM",
  "HOLLOW",
  "IRON",
  "IVORY",
  "JADE",
  "LUNAR",
  "MOSSY",
  "ONYX",
  "RUNIC",
  "SABLE",
  "SILVER",
  "STORM",
  "SUNLIT",
  "THORN",
  "VELVET",
  "WILD",
];
const CODE_NOUN = [
  "ANVIL",
  "BADGER",
  "BEACON",
  "CROWN",
  "DRAKE",
  "FALCON",
  "FERN",
  "GOBLET",
  "GRIFFIN",
  "HOUND",
  "LANTERN",
  "LOTUS",
  "MOTH",
  "OWL",
  "RAVEN",
  "RELIC",
  "ROSE",
  "SPIRE",
  "STAG",
  "TOME",
  "TOWER",
  "WOLF",
  "WYRM",
];
/** Human-friendly, shareable seed code such as `EMBER-OWL-4127`. */
export function makeSeedCode(rng) {
  return `${rng.pick(CODE_ADJ)}-${rng.pick(CODE_NOUN)}-${rng.int(1000, 9999)}`;
}
export function normalizeSeedCode(input) {
  return input
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
}
/** Short table code for joining a live session from a phone, e.g. `QX7K`. */
export function makeTableCode(rng) {
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  let out = "";
  for (let i = 0; i < 4; i++) out += alphabet[rng.int(0, 30)];
  return out;
}

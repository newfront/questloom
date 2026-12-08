import { OVERUSED_NAMES } from "../data/story";

const STYLES = {
  hearth: {
    first: [
      "Bran",
      "Cor",
      "Dun",
      "Ed",
      "Gar",
      "Hal",
      "Ive",
      "Jor",
      "Lan",
      "Mor",
      "Ned",
      "Os",
      "Per",
      "Ros",
      "Tam",
      "Wil",
      "Yor",
      "Bet",
      "Fen",
      "Gwen",
    ],
    last: ["ric", "wyn", "sel", "mund", "ley", "ard", "ett", "ine", "ora", "den", "a", "o"],
  },
  lyric: {
    first: ["Ae", "Cae", "Il", "Lith", "Mir", "Nae", "Syl", "Vae", "Ys", "Ori", "Esh", "Tir"],
    last: ["andir", "iel", "oriel", "wen", "aris", "ith", "eth", "orin", "ael", "ivar", "ene"],
  },
  stone: {
    first: ["Bal", "Dor", "Grim", "Hild", "Kaz", "Mag", "Rur", "Ung", "Bror", "Sig", "Ast", "Tov"],
    last: ["din", "grim", "mek", "rik", "unn", "ga", "dra", "vik", "helm", "run"],
  },
  ember: {
    first: ["Ar", "Bal", "Dra", "Gha", "Kri", "Mor", "Sha", "Vor", "Xan", "Zor", "Ith", "Ur"],
    last: ["ax", "esh", "ith", "orn", "ix", "ura", "ak", "oth", "aryx", "imar"],
  },
  wild: {
    first: ["Snik", "Grub", "Murk", "Nob", "Skrag", "Tik", "Wiz", "Rat", "Fizz", "Bog"],
    last: ["let", "gle", "kin", "snout", "tooth", "wick", "bit", "nose", "grin"],
  },
  grave: {
    first: [
      "Mal",
      "Vor",
      "Cas",
      "Ever",
      "Sev",
      "Ash",
      "Gloam",
      "Rav",
      "Wren",
      "Ilse",
      "Odo",
      "Ber",
    ],
    last: ["gate", "moor", "well", "bane", "croft", "shade", "ric", "ina", "ard", "ott"],
  },
  dune: {
    first: ["Ash", "Bel", "Ka", "Na", "Ri", "Sa", "Ta", "Zu", "Ve", "Ilo", "Ama", "Oru"],
    last: ["mira", "dun", "ket", "shan", "rio", "tem", "ova", "lis", "eph", "adi"],
  },
};
const SURNAME_A = [
  "Ash",
  "Bright",
  "Copper",
  "Dun",
  "Elder",
  "Fair",
  "Gold",
  "Gray",
  "High",
  "Iron",
  "Long",
  "Marsh",
  "Oak",
  "Red",
  "Salt",
  "Silver",
  "Stone",
  "Under",
  "West",
  "Wind",
];
const SURNAME_B = [
  "water",
  "ford",
  "hill",
  "brook",
  "field",
  "helm",
  "hollow",
  "mantle",
  "reed",
  "ridge",
  "vale",
  "wick",
  "barrow",
  "cairn",
  "stead",
  "more",
];
const WORLD_NAME_STYLES = {
  "verdant-kingdoms": [
    ["hearth", 3],
    ["lyric", 1],
    ["stone", 1],
  ],
  hollowmere: [
    ["grave", 3],
    ["hearth", 1],
  ],
  "cinder-wastes": [
    ["ember", 2],
    ["stone", 2],
    ["grave", 1],
  ],
  frostmarch: [
    ["stone", 2],
    ["hearth", 2],
  ],
  sunscour: [
    ["dune", 3],
    ["hearth", 1],
  ],
  underreach: [
    ["stone", 2],
    ["grave", 1],
    ["lyric", 1],
  ],
  skyreach: [
    ["lyric", 2],
    ["hearth", 1],
  ],
  "sunken-archipelago": [
    ["hearth", 2],
    ["dune", 1],
    ["wild", 1],
  ],
  crossway: [
    ["hearth", 1],
    ["lyric", 1],
    ["stone", 1],
    ["ember", 1],
    ["dune", 1],
  ],
};
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
function givenName(rng, style) {
  const set = STYLES[style];
  for (let i = 0; i < 20; i++) {
    const name = cap(rng.pick(set.first) + rng.pick(set.last));
    if (!OVERUSED_NAMES.includes(name) && name.length <= 12) return name;
  }
  return cap(rng.pick(set.first) + "an");
}
function surname(rng) {
  return rng.pick(SURNAME_A) + rng.pick(SURNAME_B);
}
export function personName(rng, worldId) {
  const styles = WORLD_NAME_STYLES[worldId] ?? [["hearth", 1]];
  return `${givenName(rng, rng.weighted(styles, ([, w]) => w)[0])} ${surname(rng)}`;
}
const EPITHETS = {
  lich: [
    "the Unburied",
    "of the Ninth Bell",
    "the Patient",
    "Who Counts the Dead",
    "the Last Archivist",
  ],
  "red-dragon": [
    "the Ember Tyrant",
    "Ashwing",
    "the Gilded Hunger",
    "Cinderjaw",
    "the Furnace Queen",
  ],
  "troll-warlord": ["Gutcleaver", "the Unending", "Bonebreaker", "the Many-Mended", "Grinmaw"],
  "deep-prophet": [
    "of the Drowned Choir",
    "the Tide-Speaker",
    "Who Hears Below",
    "the Salt Saint",
    "the Bell-Ringer",
  ],
  "elder-owlbear": [
    "Old Hookbeak",
    "the Hollow-Eyed",
    "Thornclaw",
    "the Grove Terror",
    "Moonfeather",
  ],
  "hoard-mimic": [
    "the Gilded Maw",
    "the Hungry Vault",
    "Everchest",
    "the Patient Hoard",
    "Goldtongue",
  ],
};
const BOSS_STYLE = {
  lich: "grave",
  "red-dragon": "ember",
  "troll-warlord": "wild",
  "deep-prophet": "grave",
  "elder-owlbear": "wild",
  "hoard-mimic": "wild",
};
const EPITHET_ONLY = new Set(["elder-owlbear", "hoard-mimic"]);
export function villainName(rng, bossId) {
  const epithet = rng.pick(EPITHETS[bossId] ?? ["the Nameless"]);
  if (EPITHET_ONLY.has(bossId))
    return epithet.startsWith("the ")
      ? epithet.charAt(0).toUpperCase() + epithet.slice(1)
      : epithet;
  const given = givenName(rng, BOSS_STYLE[bossId] ?? "grave");
  return epithet.startsWith("of ") || epithet.startsWith("Who ")
    ? `${given} ${epithet}`
    : `${given} ${epithet.startsWith("the ") ? epithet : "the " + epithet}`.replace(
        "the the ",
        "the ",
      );
}

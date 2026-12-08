export const FACTIONS = [
  {
    id: "goblin-warband",
    name: "The Goblin Warband",
    summary: "Fey-blooded raiders who hit fast, loot faster and keep a war-beast on a chain.",
    tactics:
      "Swarm the weakest hero, flee when the boss falls; minions screen while warriors flank.",
    motives: [
      "plunder before winter",
      "prove themselves to a monstrous patron",
      "reclaim a sacred hill the settlers built on",
    ],
    roster: [
      { monsterId: "goblin-minion", role: "minion", weight: 3 },
      { monsterId: "goblin-warrior", role: "skirmisher", weight: 3 },
      { monsterId: "goblin-boss", role: "leader", weight: 1 },
      { monsterId: "owlbear", role: "brute", weight: 1 },
    ],
    bossIds: ["troll-warlord", "elder-owlbear"],
    omens: [
      "helmets nailed to trees as trophies",
      "cookfire smoke at dusk",
      "snares strung with tin bells",
    ],
    loot: ["a stolen tax chest", "a captured village charter", "a war-horn that quiets beasts"],
  },
  {
    id: "restless-dead",
    name: "The Restless Dead",
    summary: "Skeletons dragged from their graves by a will that refuses to end.",
    tactics: "Hold a shield wall and grind; archers pick off healers; the dead do not flee.",
    motives: [
      "serve the ritual that raised them",
      "guard a tomb that should stay sealed",
      "march on the town that forgot them",
    ],
    roster: [
      { monsterId: "skeleton", role: "soldier", weight: 4 },
      { monsterId: "cultist", role: "minion", weight: 1 },
    ],
    bossIds: ["lich"],
    omens: [
      "graves dug up from below",
      "crows that will not land",
      "church bells ringing on their own",
    ],
    loot: [
      "a funeral crown",
      "a bone-handled grimoire page",
      "a sealed letter to someone long dead",
    ],
  },
  {
    id: "dragon-cult",
    name: "The Cult of the Wyrm",
    summary: "Kobold zealots and robed fanatics preparing a hoard fit for a dragon god.",
    tactics: "Kobolds swarm with Pack Tactics; fanatics hold heroes in place for the beast.",
    motives: ["feed the hoard", "hatch a clutch of eggs", "crown their dragon ruler of the realm"],
    roster: [
      { monsterId: "kobold-warrior", role: "minion", weight: 4 },
      { monsterId: "cultist", role: "minion", weight: 2 },
      { monsterId: "cultist-fanatic", role: "leader", weight: 1 },
      { monsterId: "red-dragon-wyrmling", role: "brute", weight: 0.5 },
    ],
    bossIds: ["red-dragon"],
    omens: ["scorch marks shaped like wings", "tithes of melted coin", "chanting from the mines"],
    loot: ["a dragon-scale shield", "tithe ledgers naming local nobles", "a warm, humming egg"],
  },
  {
    id: "deep-cult",
    name: "The Drowned Choir",
    summary:
      "A coastal cult that sings to something beneath the waves, and the dead that rise to listen.",
    tactics: "Fanatics bind heroes; drowned dead close in; the ooze guards the shrine.",
    motives: ["open the tide-gate", "drown the old harbor god", "convert the whole fishing town"],
    roster: [
      { monsterId: "cultist", role: "minion", weight: 3 },
      { monsterId: "drowned-skeleton", role: "soldier", weight: 2 },
      { monsterId: "cultist-fanatic", role: "leader", weight: 1 },
      { monsterId: "gelatinous-cube", role: "controller", weight: 0.5 },
    ],
    bossIds: ["deep-prophet"],
    omens: [
      "wet footprints leading out of the sea",
      "a bell heard underwater",
      "fish that swim in spirals",
    ],
    loot: ["a pearl that shows the wrong sky", "the choir's hymnal", "a key made of coral"],
  },
  {
    id: "hungering-dark",
    name: "The Hungering Dark",
    summary: "The dungeon itself is hungry: mimics, oozes and the kobolds who feed them.",
    tactics: "Ambush from disguise; restrain and dissolve; kobolds trigger traps.",
    motives: [
      "lure the greedy deeper",
      "grow fat on lost treasure",
      "serve a dead wizard's last command",
    ],
    roster: [
      { monsterId: "mimic", role: "lurker", weight: 1 },
      { monsterId: "gelatinous-cube", role: "controller", weight: 1 },
      { monsterId: "kobold-warrior", role: "minion", weight: 2 },
      { monsterId: "skeleton", role: "soldier", weight: 1 },
    ],
    bossIds: ["hoard-mimic"],
    omens: [
      "treasure that is slightly too convenient",
      "a corridor polished smooth by something",
      "kobold warning glyphs",
    ],
    loot: [
      "a wizard's inventory ledger",
      "a ring that was inside an ooze",
      "a door that remembers its key",
    ],
  },
  {
    id: "wild-hunt",
    name: "The Wild Hunt",
    summary: "Fey goblins riding the storm with a maddened beast at the head of the chase.",
    tactics: "Chase and harry; beasts charge the front line while hunters shoot from the trees.",
    motives: [
      "claim a mortal as prey for the season",
      "avenge a broken fey bargain",
      "drive settlers out of the old wood",
    ],
    roster: [
      { monsterId: "goblin-warrior", role: "skirmisher", weight: 3 },
      { monsterId: "goblin-minion", role: "minion", weight: 2 },
      { monsterId: "owlbear", role: "brute", weight: 1 },
    ],
    bossIds: ["elder-owlbear", "troll-warlord"],
    omens: ["hoofbeats with no riders", "antlers hung on doors", "a horn heard on still nights"],
    loot: ["a horn of the hunt", "a token of fey safe passage", "a cloak woven from autumn leaves"],
  },
];
export const FACTION_BY_ID = Object.fromEntries(FACTIONS.map((f) => [f.id, f]));

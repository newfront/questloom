export function hasStatus(c, id) {
  return c.statuses.some((s) => s.id === id);
}
export function getStatus(c, id) {
  return c.statuses.find((s) => s.id === id);
}
export function isIncapacitated(c) {
  return (
    c.downed ||
    c.defeated ||
    ["incapacitated", "paralyzed", "stunned", "unconscious"].some((id) => hasStatus(c, id))
  );
}
const tally = () => ({ adv: 0, dis: 0, reasons: [] });
/** Advantage/disadvantage on an attack roll from attacker and target state. */
export function attackModifiers(attacker, target, ranged) {
  const t = tally();
  const adv = (why) => {
    t.adv++;
    t.reasons.push(`+${why}`);
  };
  const dis = (why) => {
    t.dis++;
    t.reasons.push(`-${why}`);
  };
  if (hasStatus(attacker, "blinded")) dis("blinded");
  if (hasStatus(attacker, "frightened")) dis("frightened");
  if (hasStatus(attacker, "poisoned")) dis("poisoned");
  if (hasStatus(attacker, "prone")) dis("prone");
  if (hasStatus(attacker, "restrained")) dis("restrained");
  if (hasStatus(attacker, "shaken")) dis("shaken");
  if (hasStatus(attacker, "invisible") || hasStatus(attacker, "hidden")) adv("unseen");
  if (hasStatus(attacker, "helped")) adv("helped");
  if (hasStatus(target, "dodging") && !isIncapacitated(target)) dis("target dodging");
  if (hasStatus(target, "invisible")) dis("target unseen");
  if (hasStatus(target, "blinded")) adv("target blinded");
  if (hasStatus(target, "restrained")) adv("target restrained");
  if (
    hasStatus(target, "paralyzed") ||
    hasStatus(target, "stunned") ||
    hasStatus(target, "unconscious") ||
    target.downed
  )
    adv("target helpless");
  if (hasStatus(target, "prone")) ranged ? dis("target prone at range") : adv("target prone");
  if (hasStatus(target, "reckless")) adv("target reckless");
  if (hasStatus(target, "guided")) adv("guiding bolt");
  return t;
}
/** Bonus dice added to attack rolls and saves (Bless, Bardic Inspiration). */
export function d20BonusDice(c) {
  const dice = [];
  const bless = getStatus(c, "blessed");
  if (bless) dice.push(bless.potency ?? "1d4");
  const insp = getStatus(c, "inspired");
  if (insp) dice.push(insp.potency ?? "1d6");
  return dice;
}
export function saveModifiers(target, ability) {
  const t = { ...tally(), autoFail: false };
  if (
    (ability === "STR" || ability === "DEX") &&
    (hasStatus(target, "paralyzed") ||
      hasStatus(target, "stunned") ||
      hasStatus(target, "unconscious") ||
      target.downed)
  )
    t.autoFail = true;
  if (ability === "DEX" && hasStatus(target, "restrained")) {
    t.dis++;
    t.reasons.push("-restrained");
  }
  if (ability === "DEX" && hasStatus(target, "dodging")) {
    t.adv++;
    t.reasons.push("+dodging");
  }
  if (ability === "STR" && hasStatus(target, "raging")) {
    t.adv++;
    t.reasons.push("+raging");
  }
  if (
    target.traits.gnomishCunning &&
    (ability === "INT" || ability === "WIS" || ability === "CHA")
  ) {
    t.adv++;
    t.reasons.push("+gnomish cunning");
  }
  return t;
}
export function acBonus(c) {
  let bonus = 0;
  if (hasStatus(c, "warded")) bonus += 5;
  return bonus;
}
/** Statuses that end when their bearer makes an attack. */
export const CONSUMED_ON_ATTACK = ["helped", "hidden", "inspired", "shaken"];
/** Statuses that end when the bearer is attacked (guiding bolt mark is consumed by the next attack against it). */
export const CONSUMED_WHEN_ATTACKED = ["guided"];
export const STATUS_LABELS = {
  blinded: { label: "Blinded", icon: "🙈", good: false },
  charmed: { label: "Charmed", icon: "💞", good: false },
  frightened: { label: "Frightened", icon: "😱", good: false },
  grappled: { label: "Grappled", icon: "🪢", good: false },
  incapacitated: { label: "Incapacitated", icon: "💫", good: false },
  invisible: { label: "Invisible", icon: "👻", good: true },
  paralyzed: { label: "Paralyzed", icon: "🧊", good: false },
  poisoned: { label: "Poisoned", icon: "🤢", good: false },
  prone: { label: "Prone", icon: "⤵️", good: false },
  restrained: { label: "Restrained", icon: "🌿", good: false },
  stunned: { label: "Stunned", icon: "💥", good: false },
  unconscious: { label: "Unconscious", icon: "💤", good: false },
  raging: { label: "Raging", icon: "🔥", good: true },
  blessed: { label: "Blessed", icon: "✨", good: true },
  marked: { label: "Hunter's Mark", icon: "🎯", good: false },
  hexed: { label: "Hexed", icon: "🕯️", good: false },
  dodging: { label: "Dodging", icon: "🛡️", good: true },
  inspired: { label: "Inspired", icon: "🎵", good: true },
  helped: { label: "Helped", icon: "🤝", good: true },
  reckless: { label: "Reckless", icon: "💢", good: true },
  hidden: { label: "Hidden", icon: "🌫️", good: true },
  warded: { label: "Warded", icon: "🔰", good: true },
  sacredWeapon: { label: "Sacred Weapon", icon: "☀️", good: true },
  guided: { label: "Outlined", icon: "🌟", good: false },
  shaken: { label: "Shaken", icon: "😵", good: false },
  enraged: { label: "Enraged", icon: "😡", good: true },
  burning: { label: "Burning", icon: "♨️", good: false },
  moonbeam: { label: "Moonbeam", icon: "🌙", good: false },
};

/** SRD: modifier = floor((score - 10) / 2). */
export const abilityMod = (score) => Math.floor((score - 10) / 2);
/** SRD: +2 at levels 1-4, +3 at 5-8, +4 at 9-12, +5 at 13-16, +6 at 17-20. */
export const proficiencyBonus = (level) =>
  2 + Math.floor((Math.max(1, Math.min(20, level)) - 1) / 4);
/** Monster proficiency bonus by challenge rating (SRD stat block table). */
export function proficiencyByCR(cr) {
  if (cr < 5) return 2;
  if (cr < 9) return 3;
  if (cr < 13) return 4;
  if (cr < 17) return 5;
  if (cr < 21) return 6;
  if (cr < 25) return 7;
  if (cr < 29) return 8;
  return 9;
}
export const fmtMod = (n) => (n >= 0 ? `+${n}` : `${n}`);

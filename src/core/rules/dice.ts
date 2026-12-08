/** Parses "2d6+3", "d20", "1d8 + 1d6 - 1", "5". Whitespace is ignored. */
function parseDice(expr) {
  const src = expr.replace(/\s+/g, "").toLowerCase();
  if (!src) return { dice: [], bonus: 0 };
  const out = { dice: [], bonus: 0 };
  const re = /([+-]?)(\d*)d(\d+)|([+-]?)(\d+)/g;
  let m;
  let consumed = 0;
  while ((m = re.exec(src))) {
    consumed += m[0].length;
    if (m[3]) {
      const sign = m[1] === "-" ? -1 : 1;
      const count = m[2] ? parseInt(m[2], 10) : 1;
      out.dice.push({ count: sign * count, sides: parseInt(m[3], 10) });
    } else if (m[5]) out.bonus += (m[4] === "-" ? -1 : 1) * parseInt(m[5], 10);
  }
  if (consumed !== src.length) throw new Error(`Bad dice expression: "${expr}"`);
  return out;
}
function formatDice(d) {
  let s = d.dice
    .filter((g) => g.count !== 0)
    .map((g) => `${g.count}d${g.sides}`)
    .join("+")
    .replace(/\+-/g, "-");
  if (d.bonus > 0) s += (s ? "+" : "") + d.bonus;
  else if (d.bonus < 0) s += String(d.bonus);
  return s || "0";
}
/** Rolls an expression. `crit` doubles the number of dice (5e critical hit rule). */
export function rollDice(rng, expr, opts: { crit?: boolean; min?: number } = {}) {
  const parsed = parseDice(expr);
  const rolls = [];
  let total = parsed.bonus;
  for (const g of parsed.dice) {
    const n = Math.abs(g.count) * (opts.crit ? 2 : 1);
    const sign = Math.sign(g.count);
    for (let i = 0; i < n; i++) {
      const r = rng.int(1, g.sides);
      rolls.push(r);
      total += sign * r;
    }
  }
  return { expr, rolls, total: Math.max(opts.min ?? 0, total) };
}
function averageDice(expr) {
  const p = parseDice(expr);
  return p.bonus + p.dice.reduce((s, g) => s + (g.count * (g.sides + 1)) / 2, 0);
}
/** Scales the number of dice (and the flat bonus) by a factor, keeping at least one die. */
/**
 * Scales an expression's average damage by `factor`, keeping the dice shape. Dice counts are
 * rounded down and the remainder becomes a flat bonus, so the average moves smoothly instead
 * of jumping when a count rounds (e.g. 3d8 × 0.5 → 1d8+2, not 2d8). Never adds a negative bonus.
 */
export function scaleDice(expr, factor) {
  const p = parseDice(expr);
  const target = averageDice(expr) * factor;
  const dice = p.dice.map((g) => ({
    count: Math.max(1, Math.floor(g.count * factor + 1e-9)),
    sides: g.sides,
  }));
  const diceAvg = dice.reduce((sum, g) => sum + (g.count * (g.sides + 1)) / 2, 0);
  return formatDice({ dice, bonus: Math.max(0, Math.round(target - diceAvg)) });
}
export function rollD20(rng, mode = "normal") {
  const a = rng.int(1, 20);
  if (mode === "normal") return { natural: a, rolls: [a], mode };
  const b = rng.int(1, 20);
  return { natural: mode === "advantage" ? Math.max(a, b) : Math.min(a, b), rolls: [a, b], mode };
}
/** Advantage and disadvantage cancel: any of each → normal (SRD "D20 Tests"). */
export function combineModes(advantage, disadvantage) {
  if (advantage > 0 && disadvantage > 0) return "normal";
  if (advantage > 0) return "advantage";
  if (disadvantage > 0) return "disadvantage";
  return "normal";
}

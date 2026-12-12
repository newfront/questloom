import { button, h } from "./dom";

/**
 * Entering d20s rolled at the table (physical dice), on a phone or the host screen. A player who
 * rolls real dice taps the number that came up; "Let the game roll" hands the roll back to the
 * digital dice, so nobody holds up the table.
 */

/** What to roll for a d20 test's mode. */
export function modeHint(mode?: string) {
  if (mode === "advantage") return "Advantage: roll two d20s and keep the higher.";
  if (mode === "disadvantage") return "Disadvantage: roll two d20s and keep the lower.";
  return "Roll one d20.";
}

/** Attack rolls: advantage isn't known until the attack lands, so the game adds a second die. */
export const ATTACK_HINT =
  "Roll a d20 for each attack. If it's at advantage or disadvantage, the game rolls the second die.";

export interface D20PadOptions {
  title: string;
  hint?: string;
  /** How many d20s in all (one per attack roll), and how many are in so far. */
  count?: number;
  done?: number;
  onPick: (natural: number) => void;
  onAuto: () => void;
  /** Optional: a way back (to pick a different action). */
  onBack?: () => void;
}

/** A 1–20 number pad: tap the number the die shows. */
export function d20Pad(o: D20PadOptions) {
  const count = o.count ?? 1;
  const step = (o.done ?? 0) + 1;
  return h(
    "div",
    { class: "d20pad stack" },
    h("h3", null, o.title),
    h(
      "p",
      { class: "dim" },
      [o.hint, count > 1 ? `Roll ${step} of ${count}.` : null].filter(Boolean).join(" "),
    ),
    h(
      "div",
      { class: "pad", role: "group", "aria-label": "The number the d20 shows" },
      Array.from({ length: 20 }, (_, i) =>
        button(String(i + 1), () => o.onPick(i + 1), {
          class: i === 19 ? "crit" : i === 0 ? "fumble" : "",
          "aria-label": `Rolled ${i + 1}`,
        }),
      ),
    ),
    h(
      "div",
      { class: "row" },
      o.onBack ? button("Back", o.onBack, { class: "ghost small" }) : null,
      button("Let the game roll", o.onAuto, { class: "ghost small" }),
    ),
  );
}

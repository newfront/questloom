import { BOSSES } from "../core/data/bosses";
import { CLASS_BY_ID, SPECIES_BY_ID } from "../core/data/classes";
import { HEROES } from "../core/data/heroes";
import { MONSTERS } from "../core/data/monsters";
import { ART } from "../game/assets";
import { button, h } from "./dom";

/** Character gallery: the 10 heroes and 10 enemies drawn for Questloom (assets/characters). */
const ENEMY_ORDER = [
  "goblin",
  "kobold",
  "skeleton",
  "cultist",
  "mimic",
  "gelatinous-cube",
  "owlbear",
  "troll",
  "lich",
  "red-dragon",
];
export function showGallery() {
  const close = () => {
    overlay.remove();
    document.removeEventListener("keydown", onKey);
  };
  const onKey = (e) => {
    if (e.key === "Escape") close();
  };
  document.addEventListener("keydown", onKey);
  const heroes = HEROES.map((hero) =>
    h(
      "div",
      { class: "card" },
      h(
        "div",
        { class: "art" },
        ART[hero.art]
          ? h("img", { src: ART[hero.art].url, alt: hero.name, loading: "lazy" })
          : null,
      ),
      h("h3", null, hero.name),
      h(
        "span",
        { class: "sub" },
        `${hero.epithet} · ${SPECIES_BY_ID[hero.speciesId]?.name} ${CLASS_BY_ID[hero.classId]?.name} · ${hero.pronouns}`,
      ),
      h("p", null, hero.bio),
    ),
  );
  const enemies = ENEMY_ORDER.map((slug) => {
    const art = ART[`enemies/${slug}`];
    const monster = MONSTERS.find((m) => m.art === `enemies/${slug}`);
    const boss = BOSSES.find((b) => b.art === `enemies/${slug}`);
    const name = monster?.name ?? boss?.name ?? slug;
    const blurb = monster?.blurb ?? boss?.blurb ?? "";
    return h(
      "div",
      { class: "card" },
      h(
        "div",
        { class: "art" },
        art ? h("img", { src: art.url, alt: name, loading: "lazy" }) : null,
      ),
      h("h3", null, name),
      h(
        "span",
        { class: "sub" },
        [
          monster
            ? `CR ${monster.cr < 1 ? `1/${Math.round(1 / monster.cr)}` : monster.cr} ${monster.role}`
            : "",
          boss ? `${monster ? " · " : ""}boss: ${boss.name}` : "",
        ].join(""),
      ),
      h("p", null, blurb),
    );
  });
  const overlay = h(
    "div",
    {
      class: "gallery-overlay",
      role: "dialog",
      "aria-modal": "true",
      "aria-label": "Character gallery",
      style:
        "position:fixed;inset:0;z-index:40;overflow:auto;background:rgba(18,16,30,0.97);padding:16px",
    },
    h(
      "div",
      { class: "stack", style: "max-width:1100px;margin:0 auto" },
      h(
        "div",
        { class: "spread" },
        h("h1", null, "Heroes & enemies"),
        button("Close ✕", close, { class: "small" }),
      ),
      h(
        "p",
        { class: "muted" },
        "Stylized vector art drawn for Questloom (CC BY 4.0). Creatures follow common fantasy lore and the SRD 5.2.1; nothing here is product identity.",
      ),
      h("h2", null, "Heroes"),
      h("div", { class: "gallery" }, heroes),
      h("h2", null, "Enemies"),
      h("div", { class: "gallery" }, enemies),
    ),
  );
  document.body.append(overlay);
  overlay.querySelector("button")?.focus();
}

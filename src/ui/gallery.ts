import { BOSSES } from "../core/data/bosses";
import { CLASS_BY_ID, SPECIES_BY_ID } from "../core/data/classes";
import { HEROES } from "../core/data/heroes";
import { MONSTERS } from "../core/data/monsters";
import {
  ART,
  ART_STYLE,
  ART_STYLES,
  artUrl,
  rememberArtStyle,
  type ArtStyle,
} from "../game/assets";
import { button, h } from "./dom";

/** Character gallery: the 10 heroes and 10 enemies, in either art style (assets/gouache, assets/characters). */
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
          ? h("img", {
              src: ART[hero.art].url,
              alt: hero.name,
              loading: "lazy",
              "data-art": hero.art,
            })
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
        art ? h("img", { src: art.url, alt: name, loading: "lazy", "data-art": art.id }) : null,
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
  // The art style toggle swaps every picture here at once, and the stage uses the choice from
  // the next game hosted (its textures load once per page).
  const CREDITS: Record<ArtStyle, string> = {
    painted:
      "Painted in gouache for Questloom with Google's Gemini image model, from the game's own character descriptions. The stage uses this style from the next game you host.",
    classic:
      "Stylized vector art drawn for Questloom (CC BY 4.0). The stage uses this style from the next game you host.",
  };
  const LORE =
    " Creatures follow common fantasy lore and the SRD 5.2.1; nothing here is product identity.";
  let style: ArtStyle = ART_STYLE;
  const credit = h("p", { class: "muted" }, CREDITS[style] + LORE);
  const styleButtons = (Object.keys(ART_STYLES) as ArtStyle[]).map((s) =>
    button(ART_STYLES[s], () => setStyle(s), {
      class: "small",
      "aria-pressed": String(s === style),
    }),
  );
  function setStyle(next: ArtStyle) {
    style = next;
    rememberArtStyle(next);
    for (const img of (overlay as HTMLElement).querySelectorAll<HTMLImageElement>("img[data-art]"))
      img.src = artUrl(img.dataset.art, next);
    for (const [i, s] of (Object.keys(ART_STYLES) as ArtStyle[]).entries())
      styleButtons[i].setAttribute("aria-pressed", String(s === next));
    credit.textContent = CREDITS[next] + LORE;
  }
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
      h("div", { class: "row" }, ...styleButtons),
      credit,
      h("h2", null, "Heroes"),
      h("div", { class: "gallery" }, heroes),
      h("h2", null, "Enemies"),
      h("div", { class: "gallery" }, enemies),
    ),
  );
  document.body.append(overlay);
  overlay.querySelector("button")?.focus();
}

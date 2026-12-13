import { DIMENSIONS } from "../core/data/dimensions";
import { WORLD_BY_ID } from "../core/data/worlds";
import { PAINTED_SETS } from "../game/render/painted";
import { createGame, type StageEffect, type StageEnv } from "../game/stage";
import { button, h, mount } from "./dom";

/**
 * The backdrop viewer (`?viewer`): a painted scene on the real stage, with each effect switched
 * on or off, any time of day or dimension, and the camera panning or held. For checking painted
 * backdrops (assets/backdrops) in the engine. The URL keeps the view, so a link reopens it:
 * `?viewer&scene=frostmarch/wilds-night&time=dusk&dim=the-dim&off=fog,lights&cam=640&party=0`.
 */
const EFFECTS: [StageEffect, string][] = [
  ["weather", "Weather"],
  ["fog", "Fog"],
  ["lights", "Lights"],
  ["aurora", "Aurora"],
  ["vignette", "Vignette"],
];
const TIMES = ["dawn", "day", "dusk", "night"];
const PARTY = ["kael", "fenwick", "pip", "hilde"];
/** The designer's pan covers scroll 380–900; the scrub reaches the whole lane. */
const CAM_MAX = 1280;

export async function startViewer(root: HTMLElement, params: URLSearchParams) {
  root.className = "viewer";
  const stageWrap = h("div", { class: "viewer-stage" });
  const bar = h("div", { class: "viewer-bar" });
  mount(root, stageWrap, bar);
  const sets = Object.values(PAINTED_SETS).sort((a, b) => (a.id < b.id ? -1 : 1));
  const worldIds = [...new Set(sets.map((s) => s.world))];
  if (!sets.length) {
    mount(bar, h("p", null, "No painted backdrops in assets/backdrops yet."));
    return;
  }
  const num = (v: string | null) => (v !== null && v !== "" && isFinite(+v) ? +v : null);
  const state = {
    scene: PAINTED_SETS[params.get("scene") ?? ""] ? params.get("scene") : sets[0].id,
    /** A time of day other than the painting's (graded), or null for as painted. */
    time: TIMES.includes(params.get("time") ?? "") ? params.get("time") : null,
    dim: DIMENSIONS.some((d) => d.id === params.get("dim")) ? params.get("dim") : "waking-world",
    procedural: params.get("backdrop") === "procedural",
    off: new Set((params.get("off") ?? "").split(",").filter(Boolean)),
    /** A held camera position, or null for the designer's pan. */
    cam: num(params.get("cam")),
    party: params.get("party") !== "0",
  };
  const { stage: stagePromise } = createGame(stageWrap);
  const stage = await stagePromise;
  await stage.ready;

  function keepUrl() {
    const q = new URLSearchParams({ viewer: "", scene: state.scene });
    if (state.time) q.set("time", state.time);
    if (state.dim !== "waking-world") q.set("dim", state.dim);
    if (state.procedural) q.set("backdrop", "procedural");
    if (state.off.size) q.set("off", [...state.off].join(","));
    if (state.cam !== null) q.set("cam", String(state.cam));
    if (!state.party) q.set("party", "0");
    history.replaceState(null, "", `?${q.toString().replace("viewer=", "viewer")}`);
  }
  let queue = Promise.resolve();
  /** Rebuilds the stage for the current state (queued, so quick clicks apply in order). */
  function apply() {
    keepUrl();
    render();
    const set = PAINTED_SETS[state.scene];
    const env: StageEnv = {
      worldId: set.world,
      dimensionId: state.dim,
      // Indoors the time changes nothing; "night" keeps the torchlight on.
      time: state.time ?? set.time ?? "night",
      location: set.location,
      seed: "viewer",
      backdrop: state.procedural ? "procedural" : set.id,
      fx: Object.fromEntries([...state.off].map((k) => [k, false])),
    };
    queue = queue
      .then(async () => {
        await stage.setEnvironment(env, false);
        await stage.showDesigner(state.party ? PARTY : []);
        if (state.cam !== null) stage.holdCamera(state.cam);
        root.dataset.ready = state.scene;
      })
      .catch((e) => console.warn("viewer", e));
  }
  const toggle = (label: string, pressed: boolean, onClick: () => void) =>
    button(label, onClick, { class: "small", "aria-pressed": String(pressed) });
  const select = (
    label: string,
    value: string,
    options: [string, string][],
    onChange: (v: string) => void,
  ) =>
    h(
      "label",
      { class: "group" },
      h("span", { class: "label" }, label),
      h(
        "select",
        { on: { change: (e) => onChange((e.target as HTMLSelectElement).value) } },
        options.map(([v, text]) => h("option", { value: v, selected: v === value }, text)),
      ),
    );
  function render() {
    const set = PAINTED_SETS[state.scene];
    const world = WORLD_BY_ID[set.world];
    const place = (s) => {
      const name = world?.locations.find((l) => l.kind === s.location)?.name ?? s.location;
      return name[0].toUpperCase() + name.slice(1);
    };
    const scrub = h("input", {
      type: "range",
      min: "0",
      max: String(CAM_MAX),
      step: "10",
      value: String(state.cam ?? 640),
      "aria-label": "Camera position",
      on: {
        input: (e) => {
          state.cam = Number((e.target as HTMLInputElement).value);
          stage.holdCamera(state.cam);
          keepUrl();
          panButton.setAttribute("aria-pressed", "false");
        },
      },
    });
    const panButton = toggle("Pan", state.cam === null, () => {
      state.cam = state.cam === null ? 640 : null;
      apply();
    });
    mount(
      bar,
      select(
        "World",
        set.world,
        worldIds.map((w): [string, string] => [w, WORLD_BY_ID[w]?.name ?? w]),
        (w) => {
          state.scene = sets.find((s) => s.world === w).id;
          apply();
        },
      ),
      select(
        "Scene",
        state.scene,
        sets
          .filter((s) => s.world === set.world)
          .map((s): [string, string] => [s.id, `${place(s)} · ${s.time ?? "indoors"}`]),
        (id) => {
          state.scene = id;
          apply();
        },
      ),
      h("span", { class: "label", title: "Keyboard: [ and ] step through every scene" }, "[ ]"),
      select(
        "Time",
        state.time ?? "",
        [
          ["", `as painted (${set.time ?? "indoors"})`],
          ...TIMES.map((t): [string, string] => [t, t]),
        ],
        (v) => {
          state.time = v || null;
          apply();
        },
      ),
      select(
        "Dimension",
        state.dim,
        DIMENSIONS.map((d): [string, string] => [d.id, d.name]),
        (v) => {
          state.dim = v;
          apply();
        },
      ),
      h(
        "div",
        { class: "group" },
        toggle("Painted", !state.procedural, () => {
          state.procedural = false;
          apply();
        }),
        toggle("Procedural", state.procedural, () => {
          state.procedural = true;
          apply();
        }),
      ),
      h(
        "div",
        { class: "group" },
        h("span", { class: "label" }, "Effects"),
        EFFECTS.map(([id, label]) =>
          toggle(label, !state.off.has(id), () => {
            if (state.off.has(id)) state.off.delete(id);
            else state.off.add(id);
            apply();
          }),
        ),
      ),
      h(
        "div",
        { class: "group" },
        h("span", { class: "label" }, "Camera"),
        panButton,
        scrub,
        toggle("Party", state.party, () => {
          state.party = !state.party;
          apply();
        }),
      ),
    );
  }
  // [ and ] step through every scene, for reviewing a whole set quickly.
  document.addEventListener("keydown", (e) => {
    if ((e.key !== "[" && e.key !== "]") || (e.target as HTMLElement).tagName === "SELECT") return;
    const i = sets.findIndex((s) => s.id === state.scene);
    state.scene = sets[(i + (e.key === "]" ? 1 : sets.length - 1)) % sets.length].id;
    apply();
  });
  apply();
}

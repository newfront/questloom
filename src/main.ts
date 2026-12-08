import "./styles.css";
import { detectRuntime } from "./runtime";
import { button, h, mount } from "./ui/dom";
import { showGallery } from "./ui/gallery";

const root = document.getElementById("app");
const params = new URLSearchParams(location.search);
const rt = detectRuntime();
async function host(share?: string) {
  root.className = "host";
  const { startHost } = await import("./ui/host");
  await startHost(root, rt, { share, speed: Number(params.get("speed")) || 1 });
}
async function player(code?: string) {
  root.className = "player";
  const { startPlayer } = await import("./ui/player");
  await startPlayer(root, rt, {
    code,
    onHost: () => {
      host();
    },
  });
}
function start() {
  root.className = "start-screen";
  mount(
    root,
    h(
      "div",
      { class: "phone", style: "max-width:760px" },
      h(
        "div",
        { class: "panel start" },
        h("div", { class: "brand" }, h("span", { class: "mark" }, "✦"), "Questloom"),
        h("h1", null, "Weave a fantasy campaign, then play it together."),
        h(
          "p",
          { class: "tagline" },
          "Roll a world, a dimension and a villain. Claude writes the story. One shared screen runs the game; everyone’s phone is a controller.",
        ),
        h(
          "div",
          { class: "choices" },
          button(
            [
              h("strong", null, "🖥 Host a table"),
              h("span", { class: "dim" }, "On the TV or laptop everyone can see."),
            ],
            () => {
              host();
            },
            { class: "choice primary" },
          ),
          button(
            [
              h("strong", null, "📱 Join a table"),
              h("span", { class: "dim" }, "On your phone, with the host’s 4-letter code."),
            ],
            () => {
              player();
            },
            { class: "choice" },
          ),
          button(
            [
              h("strong", null, "🖼 Meet the heroes"),
              h("span", { class: "dim" }, "10 heroes and 10 enemies."),
            ],
            () => showGallery(),
            { class: "choice" },
          ),
        ),
        h(
          "p",
          { class: "dim" },
          "Playing alone? Host on this device: heroes nobody claims are played from the host screen.",
        ),
        h(
          "p",
          { class: "dim" },
          "5E compatible. Rules content from the System Reference Document 5.2.1 by Wizards of the Coast LLC (CC BY 4.0). Questloom is not affiliated with or endorsed by Wizards of the Coast.",
        ),
      ),
    ),
  );
}
const join = params.get("join");
const share = params.get("share") ?? undefined;
if (join) player(join);
else if (params.has("host") || share) host(share);
else start();

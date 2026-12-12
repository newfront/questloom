import { SKILLS } from "../core/ai/skills";
import { narrate } from "../core/ai/weaver";
import { describeEncounter } from "../core/campaign/blueprint";
import { SLOT_IDS, SLOT_LABELS, slotInfo, slotOptions, toShareString } from "../core/campaign/seed";
import { CLASS_BY_ID, SPECIES_BY_ID } from "../core/data/classes";
import { DIMENSION_BY_ID } from "../core/data/dimensions";
import { HERO_BY_ID, HEROES } from "../core/data/heroes";
import { TONE_BY_ID, TWIST_BY_ID } from "../core/data/story";
import { WORLD_BY_ID } from "../core/data/worlds";
import { fmtMod } from "../core/rules/abilities";
import { ART } from "../game/assets";
import { createGame } from "../game/stage";
import { HostSession } from "../session/host-session";
import { TableHost } from "../session/table";
import { ATTACK_HINT, d20Pad, modeHint } from "./dice-entry";
import { button, copyText, h, mount, storage, toast } from "./dom";
import type { Phase } from "../net/protocol";
import type { RuntimeDetection } from "../runtime";
import { showGallery } from "./gallery";

/**
 * The host screen (the shared TV or laptop): Campaign Designer, story, scenes and fights
 * over the live 2.5D diorama. Phones join with the table code (see player.ts).
 */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export interface HostOptions {
  /** A share code to load (from `?share=`). */
  share?: string;
  /** Animation speed multiplier (from `?speed=`), clamped to 0.5–6. */
  speed?: number;
  /** Offers a "Join a table instead" button. */
  onJoin?: () => void;
}

export async function startHost(root: HTMLElement, rt: RuntimeDetection, opts: HostOptions = {}) {
  const store = storage();
  const stageWrap = h("div", { id: "stage-wrap" });
  const ui = h("div", { id: "ui" });
  mount(root, stageWrap, ui);
  let runtime = rt.initial;
  const session = new HostSession();
  if (opts.share && !session.loadShare(opts.share))
    toast("That share code did not load; rolled a fresh campaign.");
  const last = store.get("questloom:last-share");
  if (!opts.share && last) session.loadShare(last);
  const { stage: stagePromise } = createGame(stageWrap);
  const stage = await stagePromise;
  await stage.ready;
  stage.speed = Math.max(0.5, Math.min(6, opts.speed ?? 1));
  runtime = await Promise.race([rt.upgraded, sleep(4000).then(() => rt.initial)]);
  rt.upgraded
    .then((r) => {
      if (r.llm && !runtime.llm) {
        runtime = { ...runtime, llm: r.llm, narrator: r.narrator ?? runtime.narrator };
        schedule();
      }
    })
    .catch(() => undefined);
  let renderQueued = false;
  let narrating = store.get("questloom:narrate") === "1";
  /** Real dice for the heroes played on this screen: checks and attacks wait for the d20 rolled. */
  let handDice = store.get("questloom:dice") === "1";
  /** A host-played hero's action, waiting for the d20s rolled at the table for its attacks. */
  let handAttack: {
    heroId: string;
    actionId: string;
    targetId?: string;
    need: number;
    got: number[];
  } | null = null;
  let weaveStage = "";
  let weaveChars = 0;
  let selHero = null;
  let pendingAct = null;
  let busy = false;
  let pumpTimer;
  let ideaText = "";
  let ideaHero = "";
  let ideaBusy = false;
  let flourish = null;
  /** The skill check whose d20 is still rolling on the stage; its result waits until it lands. */
  let rolling = null;
  /** Who writes the story: Claude for Claude models (claude.ai, or the gateway's default), else neutral. */
  const writer = () => (/claude/i.test(runtime.llm?.label ?? "") ? "Claude" : "The storyteller");
  let table = null;
  const room = await runtime.openRoom(session.tableCode).catch(() => null);
  if (room)
    table = new TableHost(session, room, {
      freeActions: () => !!runtime.llm,
      rolling: () => !!rolling && rolling === session.lastCheck,
      onPlayers: () => schedule(),
      onFreeAction: (_peer, heroId, text) => {
        propose(heroId, text);
      },
      // A phone's d20 for the pending check (0: let the game roll it).
      onRoll: (_peer, natural) => finishRoll(natural),
    });
  async function propose(heroId, text) {
    const res = await session.proposeAction(runtime.llm, SKILLS.tableNarrator, heroId, text);
    const name = HERO_BY_ID[heroId]?.name.split(" ")[0] ?? "A hero";
    toast(
      res.ok ? `${name}'s idea is on the table: ${res.option.label}` : `${name}: ${res.reason}`,
    );
  }
  let stageQueue = Promise.resolve();
  const onStage = (fn) => (stageQueue = stageQueue.then(fn).catch((e) => console.warn("stage", e)));
  let stageKey = "";
  function envFor() {
    const bp = session.bp;
    if (!bp || session.phase === "lobby" || session.phase === "weaving")
      return {
        worldId: session.seed.slots.world.id,
        dimensionId: session.seed.slots.dimension.id,
        time: "day",
        seed: session.seed.code,
      };
    const i = session.phase === "briefing" ? 0 : session.sceneIndex;
    const s = bp.scenes[i];
    return {
      worldId: bp.worldId,
      dimensionId: bp.dimensionId,
      time: s.timeOfDay,
      location: s.locationKind,
      seed: `${bp.seedCode}-${s.id}`,
    };
  }
  function syncStage() {
    const heroIds = session.bp?.heroIds ?? session.seed.heroIds;
    const env = envFor();
    const p = session.phase;
    const mode =
      p === "scene" || p === "combat"
        ? `scene${session.sceneIndex}`
        : p === "epilogue"
          ? "end"
          : "designer";
    const key = `${mode}|${JSON.stringify(env)}|${mode === "designer" ? heroIds.join(",") : ""}`;
    if (key === stageKey || p === "combat") return;
    const changedScene = !stageKey.startsWith(`${mode}|`);
    stageKey = key;
    if (mode === "designer")
      onStage(async () => {
        await stage.setEnvironment(env, true);
        await stage.showDesigner(heroIds);
      });
    else if (mode === "end")
      onStage(async () => {
        await stage.setEnvironment(env, true);
      });
    else if (changedScene && session.sceneStage === "open")
      onStage(async () => {
        await stage.setEnvironment(env, true);
        await stage.explore(heroIds);
      });
  }
  stage.lookupAction = (actorId, actionId) => {
    const c = session.engine?.byId(actorId);
    const a =
      c?.actions.find((x) => x.id === actionId) ??
      c?.legendary?.actions.find((x) => x.id === actionId);
    return a ? { tags: a.tags ?? [], icon: a.icon } : undefined;
  };
  stage.onTap = (combatantId) => {
    if (!pendingAct || !session.engine) return;
    if (
      session.engine
        .validTargets(`hero-${pendingAct.heroId}`, pendingAct.actionId)
        .includes(combatantId)
    )
      planWith(combatantId);
  };
  /** While a host-controlled hero picks a target, the valid targets glow on the stage. */
  function syncTargets() {
    const e = session.engine;
    const picking = session.phase === "combat" && e?.phase === "heroes" && pendingAct && !busy;
    stage.setTargets(
      picking ? e.validTargets(`hero-${pendingAct.heroId}`, pendingAct.actionId) : [],
    );
  }
  function speak(text) {
    runtime.narrator?.speak(text);
  }
  const speakBtn = (text) =>
    runtime.narrator
      ? button("🔊", () => speak(text), {
          class: "small icon ghost",
          title: `Read aloud (${runtime.narrator.label})`,
          "aria-label": "Read aloud",
        })
      : null;
  function schedule() {
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(() => {
      renderQueued = false;
      render();
    });
  }
  session.onChange(schedule);
  let lastSpoken = "";
  function render() {
    const focusId = document.activeElement?.id;
    syncStage();
    syncTargets();
    const top = renderTop();
    let body;
    switch (session.phase) {
      case "lobby":
        body = renderLobby();
        break;
      case "weaving":
        body = renderWeaving();
        break;
      case "briefing":
        body = renderBriefing();
        break;
      case "scene":
        body = renderScene();
        break;
      case "combat":
        body = renderCombat();
        break;
      case "epilogue":
        body = renderEpilogue();
    }
    root.dataset.phase = session.phase;
    mount(ui, top, body);
    if (focusId) document.getElementById(focusId)?.focus();
    if (session.phase === "lobby") store.set("questloom:last-share", toShareString(session.seed));
    if (narrating && session.phase === "scene" && session.sceneStage === "open") {
      const text = session.scene().text.readAloud;
      if (text !== lastSpoken) {
        lastSpoken = text;
        speak(text);
      }
    }
    if (session.phase === "combat") maybePump();
  }
  function doomPips() {
    if (!session.bp) return null;
    const max = session.bp.doom.max;
    return h(
      "span",
      {
        class: "chip",
        title:
          "Doom clock: failed checks tick it. At 3 the villain gains a minion; at 6 the villain is ready for you.",
      },
      "Doom ",
      h(
        "span",
        { class: "doom" },
        Array.from({ length: max }, (_, i) => h("i", { class: i < session.doom ? "on" : "" })),
      ),
    );
  }
  function renderTop() {
    const players = table?.players.size ?? 0;
    return h(
      "div",
      { class: "top" },
      h(
        "div",
        { class: "row" },
        h("div", { class: "brand" }, h("span", { class: "mark" }, "✦"), "Questloom"),
        session.story && session.phase !== "lobby"
          ? h("span", { class: "chip" }, session.story.title)
          : null,
      ),
      h(
        "div",
        { class: "row" },
        doomPips(),
        table
          ? h(
              "span",
              { class: "chip", title: `Phones join with this code (${table.room.kind})` },
              "📱 ",
              h("span", { class: "code" }, session.tableCode),
              ` · ${players}`,
            )
          : null,
        h(
          "span",
          {
            class: `chip ${runtime.llm ? "good" : ""}`,
            title: runtime.llm
              ? `Storylines are written by ${writer()}`
              : "No LLM connected: the offline storyteller writes the story",
          },
          runtime.llm ? `✦ ${runtime.llm.label}` : "Offline storyteller",
        ),
        button("🖼", () => showGallery(), {
          class: "small icon",
          title: "Character gallery",
          "aria-label": "Character gallery",
        }),
        runtime.narrator
          ? button(
              narrating ? "🔊" : "🔈",
              () => {
                narrating = !narrating;
                store.set("questloom:narrate", narrating ? "1" : "0");
                if (!narrating) runtime.narrator?.stop();
                schedule();
              },
              {
                class: "small icon",
                title: narrating ? "Narrator on" : "Narrator off",
                "aria-label": "Toggle narrator",
              },
            )
          : null,
      ),
    );
  }
  function heroImg(id, cls = "") {
    const hero = HERO_BY_ID[id];
    const art = hero ? ART[hero.art] : undefined;
    return art ? h("img", { src: art.url, alt: hero.name, class: cls, loading: "lazy" }) : null;
  }
  function slotCard(slot) {
    const st = session.seed.slots[slot];
    const info = slotInfo(slot, st.id);
    const options = slotOptions(session.seed, slot);
    const select = h(
      "select",
      {
        id: `slot-${slot}`,
        "aria-label": SLOT_LABELS[slot],
        on: { change: (e) => session.choose(slot, e.target.value) },
      },
      options.map((id) =>
        h("option", { value: id, selected: id === st.id }, slotInfo(slot, id).name),
      ),
    );
    return h(
      "div",
      { class: `slot ${st.locked ? "locked" : ""}` },
      h(
        "div",
        { class: "spread" },
        h("span", { class: "slot-label" }, SLOT_LABELS[slot]),
        h(
          "div",
          { class: "slot-actions" },
          button("🎲", () => session.reroll(slot), {
            class: "small icon",
            title: `Reroll ${SLOT_LABELS[slot]}`,
            disabled: st.locked || options.length < 2,
            "aria-label": `Reroll ${SLOT_LABELS[slot]}`,
          }),
          button(st.locked ? "🔒" : "🔓", () => session.toggleLock(slot), {
            class: `small icon ${st.locked ? "on" : ""}`,
            title: st.locked ? "Unlock" : "Lock",
            "aria-label": st.locked ? `Unlock ${SLOT_LABELS[slot]}` : `Lock ${SLOT_LABELS[slot]}`,
          }),
        ),
      ),
      select,
      h("div", { class: "slot-sum" }, info.summary),
    );
  }
  function renderLobby() {
    const seed = session.seed;
    const claims = table?.claims ?? {};
    const players = [...(table?.players.values() ?? [])];
    const share = toShareString(seed);
    return h(
      "div",
      { class: "dock side tall" },
      h(
        "div",
        { class: "panel stack" },
        h(
          "div",
          { class: "spread" },
          h("h1", null, "Campaign Designer"),
          h(
            "div",
            { class: "row" },
            h(
              "span",
              {
                class: "chip",
                title: "Seed code: the same code and choices always build the same campaign",
              },
              h("span", { class: "code" }, seed.code),
            ),
            button(
              "Copy share code",
              async () =>
                toast((await copyText(share)) ? "Share code copied." : `Share code: ${share}`),
              { class: "small" },
            ),
            button("New seed", () => session.newSeed(), { class: "small" }),
          ),
        ),
        h(
          "p",
          { class: "muted" },
          "Roll a world, a dimension, the enemies and the rest. Lock what you like and reroll the others. The code builds the structure; Claude writes the story.",
        ),
        h("div", { class: "slots" }, SLOT_IDS.map(slotCard)),
        h(
          "div",
          { class: "row" },
          button("🎲 Reroll everything unlocked", () => session.rerollAll()),
        ),
        h(
          "div",
          { class: "spread" },
          h("h3", null, "Party"),
          h("span", { class: "dim" }, `${seed.heroIds.length} heroes · pick 2–5`),
        ),
        h(
          "div",
          { class: "party" },
          HEROES.map((hero) => {
            const on = seed.heroIds.includes(hero.id);
            const who = claims[hero.id] ? table?.players.get(claims[hero.id])?.name : "";
            return button(
              [
                heroImg(hero.id),
                h("span", { class: "nm" }, hero.name.split(" ")[0]),
                h("span", { class: "cl" }, CLASS_BY_ID[hero.classId]?.name ?? ""),
                h("span", { class: "who" }, who ? `📱 ${who}` : ""),
              ],
              () => session.toggleHero(hero.id),
              {
                class: `pick ${on ? "on" : ""}`,
                "aria-pressed": on ? "true" : "false",
                title: `${hero.name}, ${hero.epithet}`,
              },
            );
          }),
        ),
        h(
          "div",
          { class: "row levels" },
          h("span", { class: "dim" }, "Level"),
          [1, 2, 3, 4, 5].map((lv) =>
            button(String(lv), () => session.setLevel(lv), {
              class: `small ${seed.level === lv ? "on" : ""}`,
              "aria-pressed": seed.level === lv ? "true" : "false",
            }),
          ),
        ),
        table
          ? h(
              "div",
              { class: "stack" },
              h("h3", null, "Players"),
              h(
                "p",
                { class: "how" },
                `Each player opens this same page on a phone, taps “Join a table” and enters `,
                h("b", { class: "code" }, session.tableCode),
                ". Heroes nobody claims are played from this screen.",
              ),
              players.length
                ? h(
                    "div",
                    { class: "players" },
                    players.map((p) =>
                      h(
                        "span",
                        { class: `chip ${p.ready ? "good" : ""}` },
                        `${p.ready ? "✓ " : ""}${p.name} · ${p.hero ? HERO_BY_ID[p.hero]?.name.split(" ")[0] : "choosing…"}`,
                      ),
                    ),
                  )
                : h("span", { class: "dim" }, `No phones yet (rooms: ${table.room.kind}).`),
            )
          : null,
        h(
          "p",
          { class: "dim" },
          runtime.llm
            ? `Storyteller: ${runtime.llm.label}. Weaving takes a minute or so.`
            : "Storyteller: offline. For Claude-written stories, give the game server a Neon AI Gateway credential (NEON_AI_GATEWAY_BASE_URL and NEON_AI_GATEWAY_TOKEN), or open Questloom on claude.ai.",
        ),
        h(
          "div",
          { class: "row" },
          button(
            "✦ Weave the story",
            () => {
              weave();
            },
            { class: "primary big grow" },
          ),
          opts.onJoin
            ? button("📱 Join a table instead", () => opts.onJoin(), { class: "ghost small" })
            : null,
        ),
      ),
    );
  }
  async function weave() {
    weaveStage = "thinking";
    weaveChars = 0;
    let lastPaint = 0;
    await session.weaveCampaign(runtime.llm, SKILLS.campaignWeaver, {
      tier: "default",
      onProgress: (stg, chars) => {
        weaveStage = stg;
        if (chars !== undefined) weaveChars = chars;
        const now = Date.now();
        if (now - lastPaint > 250) {
          lastPaint = now;
          schedule();
        }
      },
    });
    const w = session.weave;
    if (w?.error && session.phase === "briefing" && !w.error.startsWith("Skipped"))
      toast(`${writer()} was unavailable, so the offline storyteller wrote this one.`);
  }
  function renderWeaving() {
    const bp = session.bp;
    const labels = {
      thinking: "Reading the campaign blueprint…",
      writing: `Writing the storyline… ${weaveChars.toLocaleString()} characters`,
      checking: "Checking every rule…",
      repairing: "Fixing a few details…",
    };
    return h(
      "div",
      { class: "dock center" },
      h(
        "div",
        { class: "panel weave" },
        h("div", { class: "spinner", role: "progressbar", "aria-label": "Weaving" }),
        h("h2", null, runtime.llm ? `${writer()} is weaving your story` : "Weaving your story"),
        h("p", { class: "muted" }, labels[weaveStage] ?? "Weaving…"),
        bp
          ? h(
              "div",
              { class: "skeleton" },
              bp.scenes.map((s) =>
                h(
                  "span",
                  { class: "chip" },
                  `${s.index + 1}. ${s.kind === "boss" ? "👑" : s.kind === "combat" ? "⚔" : s.kind === "social" ? "💬" : "🧭"} ${s.locationName}`,
                ),
              ),
            )
          : null,
        h(
          "p",
          { class: "dim" },
          "The code already fixed the scenes, enemies, clues and names. The storyteller writes the words.",
        ),
        h(
          "div",
          { class: "row" },
          button("Play offline now", () => session.playOffline(), { class: "small" }),
          button("Cancel", () => session.cancelWeave(), { class: "small ghost" }),
        ),
      ),
    );
  }
  function renderBriefing() {
    const story = session.story;
    const bp = session.bp;
    const dim = DIMENSION_BY_ID[bp.dimensionId];
    const twist = TWIST_BY_ID[bp.twistId];
    const w = session.weave;
    const source =
      w?.source === "llm"
        ? `Written by ${writer()} in ${Math.round(w.ms / 1000)} s${w.attempts > 1 ? " (one repair pass)" : ""}`
        : "Written by the offline storyteller";
    return h(
      "div",
      { class: "dock center tall" },
      h(
        "div",
        { class: "panel stack" },
        h(
          "span",
          { class: "dim" },
          `${WORLD_BY_ID[bp.worldId]?.name} · ${dim?.name} · level ${bp.level} · ${bp.scenes.length} scenes`,
        ),
        h("h1", null, story.title),
        h("p", { class: "muted" }, story.logline),
        h("div", { class: "spread" }, h("h3", null, "The hook"), speakBtn(story.hook)),
        h("p", { class: "readaloud" }, story.hook),
        h("h3", null, "The party"),
        h(
          "div",
          { class: "stack" },
          bp.heroIds.map((id) => {
            const hero = HERO_BY_ID[id];
            const who = table?.playerFor(id)?.name;
            return h(
              "div",
              { class: "heroline" },
              heroImg(id),
              h(
                "div",
                null,
                h("b", null, hero.name),
                h(
                  "span",
                  { class: "dim" },
                  ` · ${CLASS_BY_ID[hero.classId]?.name} · ${SPECIES_BY_ID[hero.speciesId]?.name}${who ? ` · 📱 ${who}` : ""}`,
                ),
                h("p", { class: "dim" }, `Wants: ${hero.want} · Flaw: ${hero.flaw}`),
              ),
            );
          }),
        ),
        dim && dim.rules.length
          ? h(
              "div",
              { class: "rules" },
              h("h3", null, `Rules of ${dim.name}`),
              dim.rules.map((r) => h("p", { class: "rule" }, h("b", null, `${r.name}. `), r.text)),
            )
          : null,
        twist
          ? h("p", { class: "rule" }, h("b", null, `Twist — ${twist.name}. `), twist.text)
          : null,
        h(
          "p",
          { class: "rule" },
          h("b", null, "Doom clock. "),
          "Failed checks tick it. At 3 the villain gains a minion; at 6 the villain is ready for you. Find two of the three lair clues and you get the drop on the villain instead.",
        ),
        h("p", { class: "dim" }, source),
        h(
          "div",
          { class: "row" },
          button("Begin ▶", () => session.begin(), { class: "primary big grow" }),
          button("Back to designer", () => session.backToDesigner(), { class: "small ghost" }),
        ),
      ),
    );
  }
  function sceneHeader() {
    const { bp, text } = session.scene();
    const total = session.bp.scenes.length;
    return [
      h(
        "span",
        { class: "dim" },
        `Scene ${bp.index + 1} of ${total} · Act ${bp.act} · ${bp.locationName} · ${bp.timeOfDay}`,
      ),
      h("div", { class: "spread" }, h("h2", null, text.title), speakBtn(text.readAloud)),
    ];
  }
  function optionMeta(o) {
    const p = session.preview(o);
    const who = p.hero.name.split(" ")[0];
    const mode =
      p.mode === "advantage"
        ? ", with Advantage"
        : p.mode === "disadvantage"
          ? ", with Disadvantage"
          : "";
    const help =
      p.helper && p.mode === "advantage" ? ` (${p.helper.name.split(" ")[0]} helps)` : "";
    return `${o.skill} DC ${o.dc} · ${who} rolls ${fmtMod(p.modifier)}${mode}${help}`;
  }
  function renderScene() {
    const { bp, text } = session.scene();
    const fight = session.isFightScene();
    const left = [];
    const parts = [];
    if (session.sceneStage === "open") {
      left.push(h("p", { class: "readaloud" }, text.readAloud));
      if (text.objective) left.push(h("p", { class: "objective" }, `Goal: ${text.objective}`));
      if (fight) {
        const enemies = bp.encounter ? describeEncounter(bp.encounter.monsterIds) : "";
        const notes = [];
        if (bp.kind === "boss") {
          const m = session.finalFightModifiers();
          if (m.extraMinion)
            notes.push("The doom clock passed 3: one more minion guards the lair.");
          if (m.surprised === "enemies")
            notes.push(
              `You found ${m.lairClues} lair clues: you know the way in, and the enemy is caught by surprise.`,
            );
          if (m.surprised === "heroes")
            notes.push(
              "The doom clock is full: the villain is ready for you. You are caught by surprise.",
            );
        } else if (session.fights === 0 && TWIST_BY_ID[session.bp.twistId]?.effect === "traitor")
          notes.push(
            "Expected guests: the enemy knows you are coming. You are caught by surprise.",
          );
        left.push(text.combatIntro ? h("p", { class: "muted" }, text.combatIntro) : null);
        parts.push(
          h(
            "p",
            { class: "rule" },
            h("b", null, "Enemies: "),
            enemies,
            text.terrain ? ` · Terrain: ${text.terrain}` : "",
          ),
          notes.map((n) => h("p", { class: "rule" }, n)),
          h(
            "div",
            { class: "row actionbar" },
            button(
              bp.kind === "boss" ? "👑 Face the villain" : "⚔ Fight!",
              () => {
                runCombat();
              },
              { class: "primary big grow" },
            ),
          ),
        );
      } else if (session.pendingRoll) {
        parts.push(pendingRollPanel());
      } else {
        const opts = session.options();
        const tally = session.tally();
        const myVote = session.votes.get("host");
        const leading = session.leading();
        parts.push(
          h(
            "div",
            { class: "spread" },
            h("h3", null, "What do you do?"),
            h(
              "span",
              { class: "dim" },
              table && table.players.size
                ? "Phones vote; tap to add the table’s vote."
                : "Tap a choice, then roll.",
            ),
          ),
          h(
            "div",
            { class: "approaches" },
            opts.map((o) =>
              button(
                [
                  h("span", { class: "lbl" }, o.custom ? `✦ ${o.label}` : o.label),
                  h("span", { class: "votes" }, tally[o.id] ? String(tally[o.id]) : ""),
                  h("span", { class: "meta" }, optionMeta(o)),
                ],
                () => session.vote("host", o.id),
                {
                  class: `approach ${o.custom ? "custom" : ""} ${myVote === o.id ? "on" : ""}`,
                  "aria-pressed": myVote === o.id ? "true" : "false",
                },
              ),
            ),
          ),
          runtime.llm ? ideaBox() : null,
          h(
            "div",
            { class: "row actionbar" },
            button(
              leading ? `🎲 Roll: ${leading.label}` : "🎲 Roll the first choice",
              () => startRoll(),
              { class: "primary big grow" },
            ),
            diceToggle(),
            button("Skip (costs 1 doom)", () => session.skipScene(), {
              class: "small ghost",
              title: "Move on without a roll: counts as a failure",
            }),
          ),
        );
      }
    } else if (rolling && rolling === session.lastCheck) {
      const who = HERO_BY_ID[rolling.heroId]?.name.split(" ")[0] ?? "A hero";
      left.push(h("p", { class: "readaloud" }, `🎲 ${who} rolls ${rolling.skill}…`));
      parts.push(h("p", { class: "dim" }, `Against DC ${rolling.dc}. Watch the dice.`));
    } else {
      const [head, ...rest] = resultView();
      left.push(head);
      parts.push(
        rest,
        h(
          "div",
          { class: "row actionbar" },
          button(
            session.sceneIndex >= session.bp.scenes.length - 1 ? "To the epilogue ▶" : "Continue ▶",
            () => session.next(),
            { class: "primary big grow" },
          ),
        ),
      );
    }
    return h(
      "div",
      { class: "dock bottom" },
      h(
        "div",
        { class: "panel stack" },
        sceneHeader(),
        h("div", { class: "scene-grid" }, h("div", null, left), h("div", null, parts)),
      ),
    );
  }
  /** Heroes played on this screen roll real dice: their d20s are tapped in here. */
  function diceToggle() {
    return button(
      "🎲 Real dice",
      () => {
        handDice = !handDice;
        store.set("questloom:dice", handDice ? "1" : "0");
        schedule();
      },
      {
        class: "small ghost",
        "aria-pressed": handDice ? "true" : "false",
        title:
          "Heroes played on this screen roll real d20s, and you tap in what you rolled. Phones choose for themselves.",
      },
    );
  }
  /** The roll button: a check rolled at the table waits for its d20; otherwise the game rolls. */
  function startRoll() {
    const o = session.chosenOption();
    if (!o) return;
    const heroId = session.preview(o).hero.id;
    const byHand = hostControlled(heroId) ? handDice : !!table?.rollsByHand(heroId);
    if (byHand) session.askRoll(o.id);
    else finishRoll();
  }
  /** Resolves the chosen (or pending) check; `natural` is a d20 rolled at the table, 0: the game rolls. */
  function finishRoll(natural?: number) {
    const r = session.resolve(session.pendingRoll?.optionId, natural || undefined);
    if (!r) return;
    revealCheck(r);
    narrateCheck(r);
  }
  /** A check waiting for its d20: tapped in here, or rolled on the player's phone. */
  function pendingRollPanel() {
    const ask = session.pendingRoll;
    const who = HERO_BY_ID[ask.heroId]?.name.split(" ")[0] ?? "A hero";
    if (hostControlled(ask.heroId))
      return d20Pad({
        title: `🎲 ${who}: ${ask.skill}, DC ${ask.dc}`,
        hint: modeHint(ask.mode),
        onPick: (n) => finishRoll(n),
        onAuto: () => finishRoll(),
        onBack: () => session.cancelRoll(),
      });
    const player = table?.playerFor(ask.heroId)?.name ?? "the player";
    return h(
      "div",
      { class: "stack" },
      h("h3", null, `🎲 ${player} rolls for ${who}: ${ask.skill}, DC ${ask.dc}`),
      h("p", { class: "dim" }, `${modeHint(ask.mode)} The number goes in on their phone.`),
      h(
        "div",
        { class: "row actionbar" },
        button("Roll for them", () => finishRoll(), { class: "small" }),
        button("Back to the vote", () => session.cancelRoll(), { class: "small ghost" }),
      ),
    );
  }
  /** Rolls the check's d20 on the big screen; the result panel and phones wait until it lands. */
  function revealCheck(c) {
    rolling = c;
    table?.schedule();
    const who = HERO_BY_ID[c.heroId]?.name.split(" ")[0] ?? "A hero";
    // Not queued behind other stage animations: the dice tray is a screen overlay.
    stage
      .rollCheck({
        rolls: c.rolls,
        natural: c.natural,
        modifier: c.modifier,
        total: c.total,
        dc: c.dc,
        success: c.success,
        mode: c.mode,
        label: `${who} · ${c.skill}`,
      })
      .catch((e) => console.warn("dice", e))
      .then(() => {
        if (rolling !== c) return;
        rolling = null;
        table?.schedule();
        schedule();
      });
  }
  /** Optional flourish from the table-narrator skill; the scripted result is already on screen. */
  async function narrateCheck(c) {
    if (!runtime.llm || !session.bp) return;
    const { bp, text } = session.scene();
    const line = await narrate(
      runtime.llm,
      SKILLS.tableNarrator,
      {
        kind: "check",
        scripted: c.text,
        hero: HERO_BY_ID[c.heroId]?.name,
        detail: {
          skill: c.skill,
          dc: c.dc,
          total: c.total,
          success: c.success,
          margin: c.total - c.dc,
        },
      },
      { tone: TONE_BY_ID[session.bp.toneId]?.id, scene: text.title, location: bp.locationName },
    );
    if (!line || session.lastCheck !== c) return;
    flourish = { check: c, text: line };
    if (narrating) speak(line);
    schedule();
  }
  function ideaBox() {
    const party = session.bp.heroIds;
    if (!ideaHero || !party.includes(ideaHero)) ideaHero = party[0];
    return h(
      "div",
      { class: "stack" },
      h(
        "span",
        { class: "dim" },
        "Another idea? Describe it and the storyteller turns it into a check.",
      ),
      h(
        "div",
        { class: "row" },
        h(
          "select",
          {
            id: "idea-hero",
            "aria-label": "Hero",
            on: {
              change: (e) => {
                ideaHero = e.target.value;
              },
            },
          },
          party.map((id) =>
            h(
              "option",
              { value: id, selected: id === ideaHero },
              HERO_BY_ID[id].name.split(" ")[0],
            ),
          ),
        ),
        h("input", {
          id: "idea-text",
          type: "text",
          class: "grow",
          maxLength: 160,
          placeholder: "e.g. Pip climbs the bell tower to look for tracks",
          value: ideaText,
          on: {
            input: (e) => {
              ideaText = e.target.value;
            },
          },
        }),
        button(
          ideaBusy ? "…" : "Propose",
          async () => {
            if (!ideaText.trim() || ideaBusy) return;
            ideaBusy = true;
            schedule();
            await propose(ideaHero, ideaText.trim());
            ideaBusy = false;
            ideaText = "";
            schedule();
          },
          { class: "small", disabled: ideaBusy },
        ),
      ),
    );
  }
  /** First element: the headline (dice or verdict) and story text; the rest: details. */
  function resultView() {
    const c = session.lastCheck;
    const f = session.lastFight;
    const out = [];
    if (c) {
      const hero = HERO_BY_ID[c.heroId];
      out.push(
        h(
          "div",
          { class: "stack" },
          h(
            "div",
            { class: "dice" },
            c.rolls.map((r, i) =>
              h(
                "div",
                {
                  class: `die ${c.rolls.length > 1 && r !== c.natural && !(i === 0 && c.rolls[0] === c.rolls[1]) ? "alt" : ""}`,
                },
                String(r),
              ),
            ),
            h(
              "div",
              null,
              h(
                "div",
                { class: `verdict ${c.success ? "ok" : "no"}` },
                c.success ? "Success" : "Failure",
              ),
              h(
                "div",
                { class: "dim" },
                `${hero?.name.split(" ")[0]} · ${c.skill}: ${c.natural} ${fmtMod(c.modifier)} = ${c.total} vs DC ${c.dc}${c.mode !== "normal" ? ` · ${c.mode}` : ""}`,
              ),
            ),
          ),
          h("p", { class: "readaloud" }, c.text),
          flourish?.check === c
            ? h("p", { class: "muted", style: "font-style:italic" }, flourish.text)
            : null,
        ),
      );
      if (c.doomDelta)
        out.push(
          h(
            "p",
            { class: "rule" },
            `The doom clock ticks ${c.doomDelta > 1 ? `${c.doomDelta} times` : "once"}.`,
          ),
        );
      for (const id of c.clueIds)
        out.push(h("div", { class: "clue" }, h("b", null, "Clue: "), session.clueText(id)));
    } else if (f) {
      out.push(
        h(
          "div",
          { class: "stack" },
          h(
            "div",
            { class: `verdict ${f.outcome === "victory" ? "ok" : "no"}` },
            f.outcome === "victory" ? `Victory in ${f.rounds} rounds` : "Driven off!",
          ),
          f.outcome === "defeat"
            ? h(
                "p",
                { class: "muted" },
                `The party regroups, battered but alive. The doom clock ticks ${f.doomDelta} times.`,
              )
            : null,
        ),
      );
      for (const id of f.clueIds)
        out.push(h("div", { class: "clue" }, h("b", null, "Clue: "), session.clueText(id)));
      const healed = Object.entries(f.healed as Record<string, number>)
        .filter(([, n]) => n > 0)
        .map(([id, n]) => `${HERO_BY_ID[id].name.split(" ")[0]} +${n}`);
      out.push(
        h(
          "p",
          { class: "dim" },
          `Short rest: everyone recovers half their missing HP${healed.length ? ` (${healed.join(", ")})` : ""}. Potions left: ${session.potions}.`,
        ),
      );
    } else
      out.push(h("p", { class: "muted" }, "You press on without a roll. The doom clock ticks."));
    return out;
  }
  async function runCombat() {
    const ev = session.startCombat();
    const engine = session.engine;
    // No events means the fight had already started (a double click on Fight!).
    if (!engine || !ev.length) return;
    if (narrating) {
      const t = session.scene().text.combatIntro;
      if (t) speak(t);
    }
    busy = true;
    try {
      await stageQueue;
      await stage.beginCombat(engine.snapshot());
      await stage.play(ev, engine.snapshot());
    } finally {
      busy = false;
    }
    selHero = null;
    schedule();
  }
  /** Resolves phases until the heroes must plan again (or the fight ends). */
  function maybePump() {
    const e = session.engine;
    if (!e || busy) return;
    if (e.phase === "heroes" && e.needsPlans()) return;
    if (pumpTimer) return;
    pumpTimer = setTimeout(
      () => {
        pumpTimer = undefined;
        pump();
      },
      e.phase === "heroes" ? 700 : 150,
    );
  }
  async function pump() {
    if (busy) return;
    busy = true;
    pendingAct = null;
    try {
      while (session.phase === "combat" && session.engine && !session.combatOver()) {
        const e = session.engine;
        if (e.phase === "heroes" && e.needsPlans()) break;
        const ev = session.combatStep();
        if (!ev.length && e.phase === "heroes") break;
        await stage.play(ev, e.snapshot());
        schedule();
      }
      if (session.phase === "combat" && session.combatOver()) {
        await sleep(500);
        const heroIds = session.bp.heroIds;
        session.endCombat();
        await stage.endCombat(heroIds);
        // endCombat() moves the phase on, which TypeScript cannot see through the method call.
        if ((session.phase as Phase) === "epilogue" && narrating)
          speak(
            session.outcome === "victory"
              ? session.story.epilogue.victory
              : session.story.epilogue.defeat,
          );
      }
    } finally {
      busy = false;
      selHero = null;
      schedule();
    }
  }
  function hostControlled(heroId) {
    return !table?.claims[heroId];
  }
  function planWith(targetId?: string, naturals?: number[]) {
    if (!pendingAct) return;
    const { heroId, actionId } = pendingAct;
    const need =
      handDice && !naturals ? (session.engine?.attackRolls(`hero-${heroId}`, actionId) ?? 0) : 0;
    if (need > 0) {
      // Real dice: tap in the attack rolls first (renderCombat shows the pad).
      handAttack = { heroId, actionId, targetId, need, got: [] };
      pendingAct = null;
      schedule();
      return;
    }
    const res = session.plan(heroId, actionId, targetId, naturals);
    if (!res.ok) toast(res.error);
    pendingAct = null;
    selHero = null;
    schedule();
  }
  /** A host-played hero's attack rolls are in (or handed to the game): plan the action. */
  function planHandAttack(naturals: number[]) {
    const a = handAttack;
    handAttack = null;
    if (!a) return;
    pendingAct = { heroId: a.heroId, actionId: a.actionId };
    planWith(a.targetId, naturals);
  }
  function chooseAction(heroId, actionId) {
    const e = session.engine;
    const choice = e.choicesFor(`hero-${heroId}`).find((c) => c.id === actionId);
    if (!choice) return;
    if (["self", "all-allies", "all-enemies"].includes(choice.target)) {
      pendingAct = { heroId, actionId };
      planWith();
      return;
    }
    const targets = e.validTargets(`hero-${heroId}`, actionId);
    if (targets.length === 1) {
      pendingAct = { heroId, actionId };
      planWith(targets[0]);
      return;
    }
    pendingAct = { heroId, actionId };
    schedule();
  }
  function renderCombat() {
    const e = session.engine;
    if (!e) return null;
    const snap = e.snapshot();
    const waiting = new Set(e.phase === "heroes" ? session.waitingHeroes() : []);
    const heroIds = session.bp.heroIds;
    const mine = heroIds.filter((id) => waiting.has(id) && hostControlled(id));
    if (!selHero || !mine.includes(selHero)) selHero = mine[0] ?? null;
    const phones = heroIds.filter((id) => waiting.has(id) && !hostControlled(id));
    const chips = heroIds.map((id) => {
      const c = snap.combatants.find((x) => x.id === `hero-${id}`);
      if (!c) return null;
      const low = c.hp / c.maxHp < 0.35;
      const state = c.fallen
        ? "fallen"
        : c.downed
          ? "down"
          : waiting.has(id)
            ? hostControlled(id)
              ? "your call"
              : `📱 ${table?.playerFor(id)?.name ?? "phone"}…`
            : c.planned
              ? "ready ✓"
              : "";
      return button(
        [
          heroImg(id),
          h(
            "span",
            { class: "nm" },
            `${c.name} `,
            h("span", { class: "dim" }, `${c.hp}/${c.maxHp}${c.tempHp ? ` +${c.tempHp}` : ""}`),
          ),
          h(
            "span",
            { class: "st" },
            h(
              "span",
              { class: `hp ${low ? "low" : ""}` },
              h("span", {
                style: { width: `${Math.max(0, Math.min(100, (100 * c.hp) / c.maxHp))}%` },
              }),
            ),
            state,
          ),
        ],
        () => {
          if (waiting.has(id) && hostControlled(id)) {
            selHero = id;
            pendingAct = null;
            schedule();
          } else if (c.planned && hostControlled(id) && e.phase === "heroes") {
            session.unplan(id);
            selHero = id;
          }
        },
        {
          class: `hero-chip ${waiting.has(id) ? "waiting" : ""} ${c.planned ? "planned" : ""} ${c.downed || c.fallen ? "down" : ""} ${selHero === id ? "sel" : ""}`,
          title: c.planned && hostControlled(id) ? "Tap to change this plan" : undefined,
        },
      );
    });
    const intents = snap.intents.map((i) =>
      h(
        "span",
        { class: `intent ${i.telegraph ? "warn" : ""}` },
        `${e.byId(i.actorId)?.name ?? "?"}: ${i.icon} ${i.actionName}${i.telegraph ? " ⚠" : ""}`,
      ),
    );
    const parts = [
      h(
        "div",
        { class: "spread" },
        h(
          "div",
          { class: "row" },
          h("span", { class: "chip gold" }, `Round ${snap.round}`),
          h("span", { class: "chip" }, `🧪 ${snap.potions}`),
          session.surprise && snap.round === 1
            ? h(
                "span",
                { class: "chip bad" },
                session.surprise === "heroes" ? "Surprised!" : "Ambush!",
              )
            : null,
        ),
        h("div", { class: "intents" }, intents),
      ),
      h("div", { class: "party-bar" }, chips),
    ];
    if (e.phase === "heroes" && selHero && !busy) {
      const hero = HERO_BY_ID[selHero];
      if (handAttack && handAttack.heroId === selHero) {
        const a = handAttack;
        const action = e.choicesFor(`hero-${selHero}`).find((c) => c.id === a.actionId);
        parts.push(
          d20Pad({
            title: `🎲 ${hero.name.split(" ")[0]} · ${action?.name ?? "Attack"}: roll to hit`,
            hint: ATTACK_HINT,
            count: a.need,
            done: a.got.length,
            onPick: (n) => {
              a.got.push(n);
              if (a.got.length >= a.need) planHandAttack(a.got);
              else schedule();
            },
            onAuto: () => planHandAttack(a.got),
            onBack: () => {
              handAttack = null;
              schedule();
            },
          }),
        );
      } else if (pendingAct && pendingAct.heroId === selHero) {
        const targets = e.validTargets(`hero-${selHero}`, pendingAct.actionId);
        const action = e.choicesFor(`hero-${selHero}`).find((c) => c.id === pendingAct.actionId);
        parts.push(
          h(
            "div",
            { class: "stack" },
            h(
              "span",
              { class: "dim" },
              `${hero.name.split(" ")[0]} · ${action?.name}: choose a target, or tap a glowing one in the scene`,
            ),
            h(
              "div",
              { class: "targets" },
              targets.map((t) => {
                const c = e.byId(t);
                const b = button(
                  `${c.name} ${c.downed ? "(down)" : `${c.hp}/${c.maxHp}`}`,
                  () => planWith(t),
                  { class: "small" },
                );
                // Hovering or focusing a target button brightens that combatant on the stage.
                b.addEventListener("mouseenter", () => stage.focusTarget(t));
                b.addEventListener("focus", () => stage.focusTarget(t));
                b.addEventListener("mouseleave", () => stage.focusTarget(null));
                b.addEventListener("blur", () => stage.focusTarget(null));
                return b;
              }),
              button(
                "Back",
                () => {
                  pendingAct = null;
                  schedule();
                },
                { class: "small ghost" },
              ),
            ),
          ),
        );
      } else {
        const choices = e.choicesFor(`hero-${selHero}`);
        parts.push(
          h(
            "div",
            { class: "stack" },
            h("span", { class: "dim" }, `${hero.name.split(" ")[0]}'s turn — choose an action`),
            h(
              "div",
              { class: "acts" },
              choices.map((c) =>
                button(
                  [
                    h("span", { class: "ic" }, c.icon),
                    h(
                      "span",
                      { class: "nm" },
                      `${c.short || c.name}${c.usesLeft !== undefined ? ` ×${c.usesLeft}` : ""}${c.id === "potion" ? ` (${snap.potions})` : ""}`,
                    ),
                    h(
                      "span",
                      { class: "ds" },
                      c.usable ? c.description : (c.reason ?? "Unavailable"),
                    ),
                  ],
                  () => chooseAction(selHero, c.id),
                  { class: "act", disabled: !c.usable, title: c.description },
                ),
              ),
            ),
          ),
        );
      }
    }
    const controls = [];
    if (e.phase === "heroes" && !busy) {
      if (mine.length)
        controls.push(
          button(`Autopilot (${mine.length})`, () => session.autoPlan(mine), {
            class: "small",
            title: "Let the game choose for the heroes nobody controls",
          }),
        );
      if (phones.length)
        controls.push(
          button(`Don't wait for phones (${phones.length})`, () => session.autoPlan(phones), {
            class: "small ghost",
          }),
        );
      if (!mine.length && !phones.length) controls.push(h("span", { class: "dim" }, "Resolving…"));
      if (mine.length) controls.push(diceToggle());
    } else
      controls.push(
        h("span", { class: "dim" }, e.phase === "enemies" ? "The enemies act…" : "Resolving…"),
      );
    parts.push(h("div", { class: "row" }, controls));
    return h("div", { class: "dock bottom" }, h("div", { class: "panel tight combat" }, parts));
  }
  function recap() {
    const s = session.story;
    const bp = session.bp;
    const found = [...session.found].map((id) => `- ${session.clueText(id)}`).join("\n");
    return [
      `# ${s.title}`,
      "",
      s.logline,
      "",
      `Outcome: ${session.outcome === "victory" ? "Victory" : "Defeat"} · doom ${session.doom}/${bp.doom.max} · clues ${session.found.size}/${bp.clues.length}`,
      `Party: ${bp.heroIds.map((id) => HERO_BY_ID[id].name).join(", ")} (level ${bp.level})`,
      "",
      session.outcome === "victory" ? s.epilogue.victory : s.epilogue.defeat,
      "",
      found ? `Clues found:\n${found}\n` : "",
      `Open threads:\n${s.threads.map((t) => `- ${t}`).join("\n")}`,
      "",
      `Replay this campaign with share code: ${toShareString(session.seed)}`,
    ].join("\n");
  }
  function renderEpilogue() {
    const s = session.story;
    const bp = session.bp;
    const won = session.outcome === "victory";
    const text = won ? s.epilogue.victory : s.epilogue.defeat;
    return h(
      "div",
      { class: "dock center tall" },
      h(
        "div",
        { class: "panel stack ending" },
        h(
          "div",
          { class: "spread" },
          h("h1", null, won ? "Victory" : "Defeat — for now"),
          speakBtn(text),
        ),
        h("p", { class: "readaloud" }, text),
        h(
          "div",
          { class: "stats" },
          h("span", { class: "chip" }, `Clues ${session.found.size}/${bp.clues.length}`),
          h("span", { class: "chip" }, `Doom ${session.doom}/${bp.doom.max}`),
          h("span", { class: "chip" }, `Fights ${session.fights}`),
          h("span", { class: "chip" }, `Potions left ${session.potions}`),
        ),
        h("h3", null, "Threads for next time"),
        h(
          "ul",
          { class: "threads" },
          s.threads.map((t) => h("li", null, t)),
        ),
        h(
          "div",
          { class: "row" },
          button(
            "New campaign",
            () => {
              session.backToDesigner();
              session.newSeed();
            },
            { class: "primary" },
          ),
          button("Tweak and replay", () => session.backToDesigner()),
          button(
            "Copy recap",
            async () =>
              toast(
                (await copyText(recap()))
                  ? "Recap copied (Markdown)."
                  : "Clipboard unavailable here.",
              ),
            { class: "ghost" },
          ),
        ),
      ),
    );
  }
  render();
  return session;
}

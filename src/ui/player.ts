import type { HostView, PlayerPresence } from "../net/protocol";
import type { Room } from "../net/room";
import type { Runtime, RuntimeDetection } from "../runtime";
import { CLASS_BY_ID } from "../core/data/classes";
import { HERO_BY_ID } from "../core/data/heroes";
import { ART } from "../game/assets";
import { cleanText } from "../net/protocol";
import { ATTACK_HINT, d20Pad, modeHint } from "./dice-entry";
import { button, h, mount, storage, toast } from "./dom";

/**
 * The phone controller (Jackbox-style): join with the table code, claim a hero, vote in
 * scenes and plan your hero's actions in fights. Everything renders from the host's view.
 */

/** Options for startPlayer. */
export interface PlayerOptions {
  /** Table code to join right away (from `?join=`). */
  code?: string;
  /** Switches this device to hosting. */
  onHost?: () => void;
}

export async function startPlayer(
  root: HTMLElement,
  rt: RuntimeDetection,
  opts: PlayerOptions = {},
) {
  const store = storage();
  const wrap = h("div", { class: "phone" });
  mount(root, wrap);
  let code = (opts.code ?? store.get("questloom:code") ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 4);
  let name = store.get("questloom:name") ?? "";
  let room: Room | null = null;
  let hostPeer = null;
  let view: HostView | null = null;
  let me = "";
  let pending = null;
  /** An action and target waiting for the d20s rolled at the table for its attacks. */
  let rolling: {
    hero: string;
    actionId: string;
    targetId: string;
    need: number;
    got: number[];
  } | null = null;
  /** The check (HostView ask) this phone already sent its d20 for. */
  let rollSent = "";
  let freeText = "";
  let seq = Date.now();
  const state: PlayerPresence = { table: "", name: "" };
  // Real dice: this player's checks and attacks wait for the d20s they roll at the table.
  if (store.get("questloom:dice") === "1") state.dice = 1;
  const publish = () => room?.setPresence({ p: { ...state } });
  async function join() {
    code = code
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, "")
      .slice(0, 4);
    name = cleanText(name, 24);
    if (code.length !== 4 || !name) {
      toast("Enter the 4-letter table code and your name.");
      return;
    }
    store.set("questloom:code", code);
    store.set("questloom:name", name);
    room = await (
      await Promise.race([
        rt.upgraded,
        new Promise<Runtime>((r) => setTimeout(() => r(rt.initial), 4000)),
      ])
    ).openRoom(code);
    Object.assign(state, { table: code, name });
    room.onPeers((peers) => {
      me = peers.find((p) => p.isMe)?.peer ?? me;
      const hosts = peers.filter((p) => !p.isMe && p.presence.h?.code === code);
      const host = hosts.find((p) => p.peer === hostPeer) ?? hosts[0];
      if (host) {
        hostPeer = host.peer;
        view = host.presence.h;
        if (view.ph !== "combat") pending = null;
        if (state.hero && !view.heroes.some(([id]) => id === state.hero)) {
          state.hero = undefined;
          publish();
        }
      } else view = null;
      render();
    });
    publish();
    render();
  }
  function leave() {
    room?.leave();
    room = null;
    view = null;
    hostPeer = null;
    render();
  }
  const heroArt = (id) => {
    const hero = HERO_BY_ID[id];
    return hero && ART[hero.art] ? h("img", { src: ART[hero.art].url, alt: hero.name }) : null;
  };
  function myHero() {
    if (!view || !state.hero) return undefined;
    const row = view.heroes.find(([id]) => id === state.hero);
    return row && row[4] === me ? state.hero : undefined;
  }
  function renderJoin() {
    return h(
      "div",
      { class: "panel stack" },
      h("div", { class: "brand" }, h("span", { class: "mark" }, "✦"), "Questloom"),
      h("h1", null, "Join a table"),
      h("p", { class: "muted" }, "The host screen shows a 4-letter table code."),
      h("input", {
        id: "join-code",
        type: "text",
        class: "joincode",
        maxLength: 4,
        autocomplete: "off",
        autocapitalize: "characters",
        placeholder: "CODE",
        value: code,
        "aria-label": "Table code",
        on: {
          input: (e) => {
            code = e.target.value;
          },
        },
      }),
      h("input", {
        id: "join-name",
        type: "text",
        maxLength: 24,
        placeholder: "Your name",
        value: name,
        "aria-label": "Your name",
        on: {
          input: (e) => {
            name = e.target.value;
          },
        },
      }),
      button(
        "Join",
        () => {
          join();
        },
        { class: "primary big" },
      ),
      opts.onHost
        ? button("Host a table on this device instead", () => opts.onHost(), {
            class: "ghost small",
          })
        : null,
    );
  }
  function renderWaiting() {
    return h(
      "div",
      { class: "panel stack" },
      h("div", { class: "spinner", style: "margin:0 auto" }),
      h("h2", null, `Looking for table ${code}…`),
      h(
        "p",
        { class: "muted" },
        "Keep the host screen open. On claude.ai, everyone must open the same Questloom artifact link.",
      ),
      button("Change code", leave, { class: "small ghost" }),
    );
  }
  function pickHero(v) {
    const taken = (peer) => peer && peer !== me;
    return h(
      "div",
      { class: "stack" },
      h("h3", null, "Choose your hero"),
      h(
        "div",
        { class: "party" },
        v.heroes.map(([id, nm, , , peer]) =>
          button(
            [
              heroArt(id),
              h("span", { class: "nm" }, nm),
              h("span", { class: "cl" }, CLASS_BY_ID[HERO_BY_ID[id]?.classId ?? ""]?.name ?? ""),
              h("span", { class: "who" }, peer === me ? "you" : taken(peer) ? "taken" : ""),
            ],
            () => {
              state.hero = state.hero === id ? undefined : id;
              publish();
              render();
            },
            { class: `pick ${peer === me ? "on" : ""}`, disabled: !!taken(peer) },
          ),
        ),
      ),
    );
  }
  function renderLobby(v) {
    return [
      h(
        "div",
        { class: "panel stack" },
        h("h2", null, "The host is designing a campaign"),
        h(
          "p",
          { class: "muted" },
          "Reroll anything that is not locked. The host weaves the story when everyone is ready.",
        ),
        (v.seed ?? []).map(([slot, label, locked]) =>
          h(
            "div",
            { class: "spread" },
            h(
              "div",
              null,
              h("span", { class: "slot-label" }, slot === "faction" ? "Enemies" : slot),
              h("div", null, label),
            ),
            button(
              locked ? "🔒" : "🎲",
              () => {
                state.reroll = [++seq, slot];
                publish();
              },
              { class: "small icon", disabled: !!locked, "aria-label": `Reroll ${slot}` },
            ),
          ),
        ),
      ),
      h("div", { class: "panel" }, pickHero(v)),
      readyButton(),
    ];
  }
  function readyButton() {
    return button(
      state.ready ? "Ready ✓" : "I’m ready",
      () => {
        state.ready = state.ready ? 0 : 1;
        publish();
        render();
      },
      { class: state.ready ? "on big" : "big" },
    );
  }
  function renderScene(v) {
    const parts = [];
    if (v.ask && v.ask.hero === myHero()) {
      const key = JSON.stringify(v.ask);
      const send = (n: number) => {
        state.roll = [++seq, n];
        rollSent = key;
        publish();
        render();
      };
      if (rollSent === key)
        parts.push(h("p", { class: "objective" }, "🎲 Sent. Watch the big screen."));
      else
        parts.push(
          d20Pad({
            title: `🎲 ${v.ask.name}: ${v.ask.skill}, DC ${v.ask.dc}`,
            hint: modeHint(v.ask.mode),
            onPick: send,
            onAuto: () => send(0),
          }),
        );
      return h("div", { class: "panel stack" }, parts);
    }
    if (v.msg) parts.push(h("p", { class: "objective" }, v.msg));
    if (v.vote) {
      const mine = state.vote?.[0] === v.vote.id ? state.vote[1] : undefined;
      parts.push(
        h("h3", null, v.vote.q),
        h(
          "div",
          { class: "approaches" },
          v.vote.o.map(([id, label]) =>
            button(
              [
                h("span", { class: "lbl" }, label),
                h("span", { class: "votes" }, v.vote.n[id] ? String(v.vote.n[id]) : ""),
              ],
              () => {
                state.vote = [v.vote.id, id];
                publish();
                render();
              },
              { class: `approach ${mine === id ? "on" : ""}` },
            ),
          ),
        ),
      );
      if (v.free && myHero())
        parts.push(
          h(
            "div",
            { class: "stack" },
            h("span", { class: "dim" }, "Or suggest something else for your hero:"),
            h("textarea", {
              id: "free-text",
              rows: 2,
              maxLength: 160,
              placeholder: "I climb the bell tower to look for tracks…",
              value: freeText,
              on: {
                input: (e) => {
                  freeText = e.target.value;
                },
              },
            }),
            button(
              "Suggest",
              () => {
                const t = cleanText(freeText, 160);
                if (!t) return;
                state.free = [++seq, t];
                freeText = "";
                publish();
                toast("Sent to the storyteller.");
                render();
              },
              { class: "small" },
            ),
          ),
        );
    }
    if (v.check)
      parts.push(
        h(
          "div",
          { class: "dice" },
          h("div", { class: "die" }, String(v.check.nat)),
          h(
            "div",
            null,
            h(
              "div",
              { class: `verdict ${v.check.ok ? "ok" : "no"}` },
              v.check.ok ? "Success" : "Failure",
            ),
            h(
              "div",
              { class: "dim" },
              `${v.check.hero} · ${v.check.skill} ${v.check.total} vs DC ${v.check.dc}`,
            ),
          ),
        ),
      );
    return h("div", { class: "panel stack" }, parts);
  }
  function renderCombat(v) {
    const t = v.turn;
    const hero = myHero();
    if (!t) return h("div", { class: "panel" }, "The fight begins…");
    const parts = [
      h(
        "div",
        { class: "row" },
        h("span", { class: "chip gold" }, `Round ${t.r}`),
        t.intents.map((i) => h("span", { class: `intent ${i.endsWith("⚠") ? "warn" : ""}` }, i)),
      ),
    ];
    if (!hero)
      parts.push(
        h("p", { class: "muted" }, "Watch the big screen. Claim a hero in the next lobby to play."),
      );
    else if (t.wait.includes(hero) && rolling?.hero === hero) {
      const r = rolling;
      const act = (t.acts[hero] ?? []).find(([id]) => id === r.actionId);
      parts.push(
        d20Pad({
          title: `🎲 ${act ? `${act[1]} ${act[2]}` : "Attack"}: roll to hit`,
          hint: ATTACK_HINT,
          count: r.need,
          done: r.got.length,
          onPick: (n) => {
            r.got.push(n);
            if (r.got.length >= r.need) sendAct(hero, r.actionId, r.targetId, r.got);
            else render();
          },
          onAuto: () => sendAct(hero, r.actionId, r.targetId, r.got),
          onBack: () => {
            rolling = null;
            render();
          },
        }),
      );
    } else if (t.wait.includes(hero)) {
      const acts = t.acts[hero] ?? [];
      const act = acts.find(([id]) => id === pending);
      if (act) {
        const [, icon, label, , target] = act;
        const list = target === "ally" ? t.allies : t.foes;
        parts.push(
          h("h3", null, `${icon} ${label}: choose a target`),
          h(
            "div",
            { class: "stack" },
            list.map(([id, nm, hp]) =>
              button(`${nm} · ${hp} HP`, () => chooseAct(hero, act, id), { class: "big" }),
            ),
            button(
              "Back",
              () => {
                pending = null;
                render();
              },
              { class: "ghost small" },
            ),
          ),
        );
      } else
        parts.push(
          h("h3", null, "Your move"),
          h(
            "div",
            { class: "acts" },
            acts.map((row) => {
              const [id, icon, label, usable, target] = row;
              return button(
                [h("span", { class: "ic" }, icon), h("span", { class: "nm" }, label)],
                () => {
                  if (["self", "all-allies", "all-enemies"].includes(target))
                    chooseAct(hero, row, "");
                  else {
                    pending = id;
                    render();
                  }
                },
                { class: "act", disabled: !usable },
              );
            }),
          ),
        );
    } else {
      const row = v.heroes.find(([id]) => id === hero);
      parts.push(
        h(
          "p",
          { class: "muted" },
          row && row[5].includes("d")
            ? "You are down! Allies can help you up with a potion or healing."
            : "Ready ✓ — watch the big screen.",
        ),
      );
    }
    return h("div", { class: "panel stack" }, parts);
  }
  /** An action and its target are chosen: with real dice, roll its attacks first. */
  function chooseAct(hero, row, targetId) {
    const need = row[5] ?? 0;
    if (state.dice && need > 0) {
      rolling = { hero, actionId: row[0], targetId, need, got: [] };
      pending = null;
      render();
    } else sendAct(hero, row[0], targetId);
  }
  function sendAct(hero, actionId, targetId, naturals?: number[]) {
    state.act = naturals?.length
      ? [++seq, hero, actionId, targetId, naturals]
      : [++seq, hero, actionId, targetId];
    pending = null;
    rolling = null;
    publish();
    render();
  }
  function header(v) {
    const hero = myHero();
    const row = hero ? v.heroes.find(([id]) => id === hero) : undefined;
    return h(
      "div",
      { class: "panel tight spread" },
      h(
        "div",
        { class: "me" },
        hero ? heroArt(hero) : null,
        h(
          "div",
          null,
          h("b", null, name),
          h(
            "div",
            { class: "dim" },
            hero && row ? `${row[1]}${row[3] ? ` · ${row[2]}/${row[3]} HP` : ""}` : "No hero yet",
          ),
        ),
      ),
      h(
        "div",
        { class: "stack", style: "align-items:flex-end;gap:4px" },
        h("span", { class: "chip" }, h("span", { class: "code" }, v.code)),
        button(
          "🎲 Real dice",
          () => {
            state.dice = state.dice ? undefined : 1;
            store.set("questloom:dice", state.dice ? "1" : "0");
            publish();
            render();
          },
          {
            class: "small",
            "aria-pressed": state.dice ? "true" : "false",
            title: "Roll your own d20s: checks and attacks wait for the number you roll",
          },
        ),
        v.doom
          ? h(
              "span",
              { class: "doom", title: "Doom clock" },
              Array.from({ length: v.doom[1] }, (_, i) =>
                h("i", { class: i < v.doom[0] ? "on" : "" }),
              ),
            )
          : null,
      ),
    );
  }
  function render() {
    const focusId = document.activeElement?.id;
    let body;
    if (!room) body = renderJoin();
    else if (!view) body = renderWaiting();
    else {
      const v = view;
      const main =
        v.ph === "lobby"
          ? renderLobby(v)
          : v.ph === "weaving"
            ? h(
                "div",
                { class: "panel weave" },
                h("div", { class: "spinner" }),
                h("h2", null, "The storyteller is weaving…"),
                h("p", { class: "muted" }, "This takes under a minute."),
              )
            : v.ph === "briefing"
              ? [
                  h(
                    "div",
                    { class: "panel stack" },
                    h("h1", null, v.title),
                    v.msg ? h("p", { class: "muted" }, v.msg) : null,
                    myHero() ? null : pickHero(v),
                  ),
                  readyButton(),
                ]
              : v.ph === "scene"
                ? renderScene(v)
                : v.ph === "combat"
                  ? renderCombat(v)
                  : h(
                      "div",
                      { class: "panel stack ending" },
                      h("h1", null, v.msg ?? "The end"),
                      h(
                        "p",
                        { class: "muted" },
                        `${v.title}: thanks for playing. Watch the big screen for the epilogue.`,
                      ),
                    );
      body = [header(v), main];
    }
    mount(wrap, body);
    if (focusId) document.getElementById(focusId)?.focus();
  }
  render();
  if (opts.code && name) join();
}

import { SLOT_IDS, slotInfo } from "../core/campaign/seed";
import { HERO_BY_ID } from "../core/data/heroes";
import type { ActRow, HeroRow, HostView, UnitRow } from "../net/protocol";
import type { HostSession } from "./host-session";

const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
export function buildHostView(
  s: HostSession,
  claims: Record<string, string>,
  opts: { free?: boolean; rolling?: boolean } = {},
): HostView {
  const heroIds = s.bp?.heroIds ?? s.seed.heroIds;
  const engine = s.engine;
  const waiting = new Set<string>(
    s.phase === "combat" && engine?.phase === "heroes" ? s.waitingHeroes() : [],
  );
  const heroes = heroIds
    .filter((id) => HERO_BY_ID[id])
    .map((id): HeroRow => {
      const c = engine?.byId(`hero-${id}`);
      const hp = c ? c.hp : (s.heroHp[id] ?? 0);
      const max = c ? c.maxHp : (s.heroMax[id] ?? 0);
      let flags = "";
      if (c?.downed) flags += "d";
      if (c?.defeated) flags += "x";
      if (waiting.has(id)) flags += "w";
      return [id, HERO_BY_ID[id].name.split(" ")[0], hp, max, claims[id] ?? "", flags];
    });
  const view: HostView = {
    v: 1,
    code: s.tableCode,
    ph: s.phase,
    title: short(s.story?.title ?? "Questloom", 70),
    heroes,
  };
  if (s.bp) view.doom = [s.doom, s.bp.doom.max];
  if (s.phase === "lobby") {
    view.seed = SLOT_IDS.map((slot): [string, string, 0 | 1] => [
      slot,
      short(slotInfo(slot, s.seed.slots[slot].id).name, 40),
      s.seed.slots[slot].locked ? 1 : 0,
    ]);
    view.roster = heroIds.filter((id) => !claims[id]);
  }
  if (s.phase === "briefing" && s.story) view.msg = short(s.story.logline, 200);
  if (s.phase === "scene" && s.story) {
    const { bp, text } = s.scene();
    view.msg = short(text.objective || text.title, 160);
    const ask = s.pendingRoll;
    if (ask && s.sceneStage === "open") {
      const name = HERO_BY_ID[ask.heroId]?.name.split(" ")[0] ?? ask.heroId;
      view.ask = { hero: ask.heroId, name, skill: ask.skill, dc: ask.dc, mode: ask.mode };
      view.msg = `🎲 ${name} rolls ${ask.skill} at the table…`;
    } else if (!s.isFightScene() && s.sceneStage === "open") {
      view.vote = {
        id: bp.id,
        q: short(text.title, 60),
        o: s
          .options()
          .map((o): [string, string] => [o.id, short(`${o.label} · ${o.skill} DC ${o.dc}`, 80)]),
        n: s.tally(),
      };
      if (opts.free) view.free = 1;
    }
    // While the host screen's d20 is still rolling, phones wait for it too.
    if (s.sceneStage === "result" && s.lastCheck && opts.rolling) view.msg = "🎲 Rolling…";
    else if (s.sceneStage === "result" && s.lastCheck) {
      const c = s.lastCheck;
      view.check = {
        hero: HERO_BY_ID[c.heroId]?.name.split(" ")[0] ?? c.heroId,
        skill: c.skill,
        dc: c.dc,
        nat: c.natural,
        total: c.total,
        ok: c.success ? 1 : 0,
      };
      view.msg = short(c.text, 200);
    }
    if (s.sceneStage === "result" && s.lastFight)
      view.msg =
        s.lastFight.outcome === "victory"
          ? "Victory. Short rest: everyone recovers."
          : "Driven off! The doom clock ticks.";
  }
  if (s.phase === "combat" && engine) {
    const snap = engine.snapshot();
    const acts: Record<string, ActRow[]> = {};
    for (const id of waiting)
      acts[id] = engine
        .choicesFor(`hero-${id}`)
        .map((c): ActRow => [
          c.id,
          c.icon,
          short(c.short || c.name, 14),
          c.usable ? 1 : 0,
          c.target,
          c.d20,
        ]);
    view.turn = {
      r: snap.round,
      wait: [...waiting],
      acts,
      foes: snap.combatants
        .filter((c) => c.side === "enemies" && !c.defeated)
        .map((c): UnitRow => [c.id, short(c.name, 20), c.hp]),
      allies: snap.combatants
        .filter((c) => c.side === "heroes" && !c.defeated && !c.fallen)
        .map((c): UnitRow => [c.id, short(c.name, 14), c.hp]),
      intents: snap.intents.map((i) =>
        short(
          `${engine.byId(i.actorId)?.name ?? "?"}: ${i.icon} ${i.actionName}${i.telegraph ? " ⚠" : ""}`,
          64,
        ),
      ),
    };
  }
  if (s.phase === "epilogue")
    view.msg = s.outcome === "victory" ? "Victory!" : "Defeat — but the story is not over.";
  return view;
}

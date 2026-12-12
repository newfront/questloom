import { SLOT_IDS } from "../core/campaign/seed";
import { cleanText, fitView } from "../net/protocol";
import type { Room } from "../net/room";
import type { HostSession } from "./host-session";
import { buildHostView } from "./view";

/** Callbacks from the table to the host screen. */
export interface TableHooks {
  /** Whether phones may propose free-text actions (needs an LLM). */
  freeActions?: () => boolean;
  onPlayers?: () => void;
  onFreeAction?: (peer: string, heroId: string, text: string) => void;
  /** True while the host screen's d20 is still rolling; phones get the result when it lands. */
  rolling?: () => boolean;
  /**
   * The d20 a player rolled at the table for the pending check (0: let the game roll). Without
   * this hook the table resolves the check itself.
   */
  onRoll?: (peer: string, natural: number) => void;
}

/** A connected phone. */
export interface TablePlayer {
  peer: string;
  name: string;
  hero?: string;
  ready: boolean;
  /** Rolls real dice: their hero's checks wait for the d20 they roll. */
  dice: boolean;
}

/** d20s from a phone: whole numbers 1–20, at most 8. */
function naturals(v: unknown): number[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out = v.filter((n) => Number.isInteger(n) && n >= 1 && n <= 20).slice(0, 8);
  return out.length ? out : undefined;
}

export class TableHost {
  session: HostSession;
  room: Room;
  hooks: TableHooks;
  players = new Map<string, TablePlayer>();
  /** heroId → peer */
  claims: Record<string, string> = {};
  seqs = new Map<string, number>();
  timer: ReturnType<typeof setTimeout> | undefined;
  last = "";
  offPeers: () => void;
  offSession: () => void;
  constructor(session: HostSession, room: Room, hooks: TableHooks = {}) {
    this.session = session;
    this.room = room;
    this.hooks = hooks;
    this.offPeers = room.onPeers((peers) => this.onPeers(peers));
    this.offSession = session.onChange(() => this.schedule());
    this.publish();
  }
  dispose() {
    this.offPeers();
    this.offSession();
    if (this.timer) clearTimeout(this.timer);
  }
  /** Re-publish soon (coalesces bursts of changes). */
  schedule() {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.publish();
    }, 120);
  }
  publish() {
    const view = fitView(
      buildHostView(this.session, this.claims, {
        free: this.hooks.freeActions?.() ?? false,
        rolling: this.hooks.rolling?.() ?? false,
      }),
    );
    const json = JSON.stringify(view);
    if (json === this.last) return;
    this.last = json;
    this.room.setPresence({ h: view });
  }
  fresh(peer, kind, seq) {
    if (typeof seq !== "number" || !Number.isFinite(seq)) return false;
    const key = `${peer}|${kind}`;
    if ((this.seqs.get(key) ?? -1) >= seq) return false;
    this.seqs.set(key, seq);
    return true;
  }
  onPeers(peers) {
    const s = this.session;
    const party = new Set(s.bp?.heroIds ?? s.seed.heroIds);
    const present = new Set();
    let playersChanged = false;
    for (const peer of peers) {
      if (peer.isMe) continue;
      const p = peer.presence.p;
      if (!p || typeof p !== "object" || p.table !== s.tableCode) continue;
      present.add(peer.peer);
      const name = cleanText(p.name, 24) || "Player";
      const hero = typeof p.hero === "string" && party.has(p.hero) ? p.hero : undefined;
      const prev = this.players.get(peer.peer);
      const next = { peer: peer.peer, name, hero, ready: p.ready === 1, dice: p.dice === 1 };
      if (
        !prev ||
        prev.name !== next.name ||
        prev.hero !== next.hero ||
        prev.ready !== next.ready ||
        prev.dice !== next.dice
      )
        playersChanged = true;
      this.players.set(peer.peer, next);
      for (const [h, owner] of Object.entries(this.claims))
        if (owner === peer.peer && h !== hero) {
          delete this.claims[h];
          playersChanged = true;
        }
      if (hero && !this.claims[hero]) {
        this.claims[hero] = peer.peer;
        playersChanged = true;
      }
      if (
        Array.isArray(p.vote) &&
        s.phase === "scene" &&
        p.vote[0] === s.scene().bp.id &&
        typeof p.vote[1] === "string"
      )
        s.vote(peer.peer, p.vote[1]);
      if (Array.isArray(p.act) && this.fresh(peer.peer, "act", p.act[0])) {
        const [, heroId, actionId, targetId, rolled] = p.act;
        if (
          typeof heroId === "string" &&
          this.claims[heroId] === peer.peer &&
          typeof actionId === "string"
        )
          s.plan(
            heroId,
            actionId.slice(0, 40),
            typeof targetId === "string" && targetId ? targetId.slice(0, 60) : undefined,
            naturals(rolled),
          );
      }
      // The d20 for a pending check, from the player of the hero who rolls it.
      if (Array.isArray(p.roll) && this.fresh(peer.peer, "roll", p.roll[0])) {
        const n = p.roll[1];
        const ask = s.pendingRoll;
        if (
          ask &&
          this.claims[ask.heroId] === peer.peer &&
          Number.isInteger(n) &&
          n >= 0 &&
          n <= 20
        ) {
          if (this.hooks.onRoll) this.hooks.onRoll(peer.peer, n);
          else s.resolve(ask.optionId, n || undefined);
        }
      }
      if (Array.isArray(p.reroll) && this.fresh(peer.peer, "reroll", p.reroll[0])) {
        const slot = p.reroll[1];
        if (s.phase === "lobby" && SLOT_IDS.includes(slot)) s.reroll(slot);
      }
      if (Array.isArray(p.free) && this.fresh(peer.peer, "free", p.free[0])) {
        const text = cleanText(p.free[1], 160);
        const heroId = Object.entries(this.claims).find(([, owner]) => owner === peer.peer)?.[0];
        if (text && heroId) this.hooks.onFreeAction?.(peer.peer, heroId, text);
      }
    }
    for (const peer of [...this.players.keys()]) {
      if (present.has(peer)) continue;
      this.players.delete(peer);
      s.clearVote(peer);
      for (const [h, owner] of Object.entries(this.claims))
        if (owner === peer) delete this.claims[h];
      playersChanged = true;
    }
    if (playersChanged) {
      this.hooks.onPlayers?.();
      this.schedule();
    }
  }
  /** Heroes nobody has claimed (the host screen plays them, or autopilot does). */
  unclaimed() {
    const s = this.session;
    return (s.bp?.heroIds ?? s.seed.heroIds).filter((id) => !this.claims[id]);
  }
  playerFor(heroId) {
    const peer = this.claims[heroId];
    return peer ? this.players.get(peer) : undefined;
  }
  /** Whether a hero's checks wait for a d20 rolled at the table by its player's phone. */
  rollsByHand(heroId) {
    return !!this.playerFor(heroId)?.dice;
  }
}

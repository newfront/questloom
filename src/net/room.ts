/** A small JSON object a peer publishes. Untrusted when it comes from someone else: validate before use. */
export type Presence = Record<string, any>;

/** One participant, as everyone in the room sees them. */
export interface Peer {
  peer: string;
  isMe: boolean;
  presence: Presence;
  updatedAt: number;
}

/**
 * A presence room: every peer publishes one small JSON object and sees everyone else's latest copy.
 * Questloom is host-authoritative (the host publishes `{ h: HostView }`, phones publish
 * `{ p: PlayerPresence }`; see net/protocol.ts), so this is the whole multiplayer transport.
 * Any backend that can relay presence can implement it.
 */
export interface Room {
  /** Where the room lives, shown on the host screen ("server", "this browser", "claude.ai"). */
  kind: string;
  /** Shallow-merges `patch` into this peer's presence; a null value deletes that key. */
  setPresence(patch: Presence): void;
  /** Subscribes to the peer list (called soon with the current list); returns an unsubscribe function. */
  onPeers(fn: (peers: Peer[]) => void): () => void;
  peers(): Peer[];
  leave(): void;
}

type PeersListener = (peers: Peer[]) => void;

/** The claude.ai artifact `room` capability (shape inferred from how Questloom calls it). */
interface ArtifactRooms {
  join(
    name: string,
  ): Promise<{
    peers(): ArtifactPeer[];
    onPeers(fn: (change: { peers: ArtifactPeer[] }) => void, onError: () => void): () => void;
    presence(patch: Presence): Promise<unknown>;
    leave(): void;
  }>;
}
interface ArtifactPeer extends Peer {
  sameTab: boolean;
}

const roomName = (code: string) => `ql-${code.toLowerCase().replace(/[^a-z0-9]/g, "")}`;
export async function artifactRoom(ns: ArtifactRooms, code: string): Promise<Room> {
  const r = await ns.join(roomName(code));
  const map = (list) =>
    list.map((p) => ({
      peer: p.peer,
      isMe: p.isMe && p.sameTab,
      presence: { ...p.presence },
      updatedAt: p.updatedAt,
    }));
  let latest = map(r.peers());
  const listeners = new Set<PeersListener>();
  const unsub = r.onPeers(
    (change) => {
      latest = map(change.peers);
      for (const fn of listeners) fn(latest);
    },
    () => undefined,
  );
  return {
    kind: "claude.ai",
    setPresence: (patch) => {
      r.presence(patch).catch(() => undefined);
    },
    onPeers: (fn) => {
      listeners.add(fn);
      queueMicrotask(() => fn(latest));
      return () => listeners.delete(fn);
    },
    peers: () => latest,
    leave: () => {
      unsub();
      r.leave();
    },
  };
}
export function broadcastRoom(code: string): Room {
  const me = `tab-${Math.random().toString(36).slice(2, 10)}`;
  const ch = new BroadcastChannel(`questloom-${roomName(code)}`);
  let mine: Presence = {};
  const others = new Map<string, Peer>();
  const listeners = new Set<PeersListener>();
  const snapshot = () => [
    { peer: me, isMe: true, presence: mine, updatedAt: Date.now() },
    ...others.values(),
  ];
  const notify = () => {
    const s = snapshot();
    for (const fn of listeners) fn(s);
  };
  const send = () => ch.postMessage({ t: "presence", peer: me, presence: mine });
  ch.onmessage = (ev) => {
    const m = ev.data;
    if (!m || m.peer === me) return;
    if (m.t === "presence" && m.presence) {
      const prev = others.get(m.peer);
      const changed = !prev || JSON.stringify(prev.presence) !== JSON.stringify(m.presence);
      others.set(m.peer, {
        peer: m.peer,
        isMe: false,
        presence: m.presence,
        updatedAt: changed ? Date.now() : prev.updatedAt,
      });
      if (!prev) send();
      if (changed) notify();
    } else if (m.t === "leave") {
      others.delete(m.peer);
      notify();
    }
  };
  const heartbeat = setInterval(send, 1500);
  const seen = new Map<string, number>();
  ch.addEventListener("message", (ev) => {
    const m = ev.data;
    if (m?.peer) seen.set(m.peer, Date.now());
  });
  const pruneTimer = setInterval(() => {
    const now = Date.now();
    let changed = false;
    for (const id of [...others.keys()])
      if (now - (seen.get(id) ?? 0) > 6000) {
        others.delete(id);
        changed = true;
      }
    if (changed) notify();
  }, 2000);
  window.addEventListener("beforeunload", () => ch.postMessage({ t: "leave", peer: me }));
  return {
    kind: "this browser",
    setPresence: (patch) => {
      mine = { ...mine };
      for (const [k, v] of Object.entries(patch))
        if (v === null) delete mine[k];
        else mine[k] = v;
      send();
      notify();
    },
    onPeers: (fn) => {
      listeners.add(fn);
      queueMicrotask(() => fn(snapshot()));
      return () => listeners.delete(fn);
    },
    peers: snapshot,
    leave: () => {
      clearInterval(heartbeat);
      clearInterval(pruneTimer);
      ch.postMessage({ t: "leave", peer: me });
      ch.close();
    },
  };
}
export function websocketRoom(code: string, base = location.origin.replace(/^http/, "ws")): Room {
  let ws: WebSocket | null = null;
  let me = "";
  let mine: Presence = {};
  let latest: Peer[] = [];
  const listeners = new Set<PeersListener>();
  let closed = false;
  let backoff = 500;
  const connect = () => {
    ws = new WebSocket(`${base}/ws?room=${encodeURIComponent(roomName(code))}`);
    ws.onopen = () => {
      backoff = 500;
      ws?.send(JSON.stringify({ t: "presence", presence: mine }));
    };
    ws.onmessage = (ev) => {
      try {
        const m = JSON.parse(String(ev.data));
        if (m.t === "hello" && m.you) me = m.you;
        if (m.t === "peers" && m.peers) {
          latest = m.peers.map((p) => ({ ...p, isMe: p.peer === me }));
          for (const fn of listeners) fn(latest);
        }
      } catch {}
    };
    ws.onclose = () => {
      if (!closed) setTimeout(connect, (backoff = Math.min(8000, backoff * 2)));
    };
  };
  connect();
  return {
    kind: "server",
    setPresence: (patch) => {
      mine = { ...mine };
      for (const [k, v] of Object.entries(patch))
        if (v === null) delete mine[k];
        else mine[k] = v;
      if (ws?.readyState === WebSocket.OPEN)
        ws.send(JSON.stringify({ t: "presence", presence: mine }));
    },
    onPeers: (fn) => {
      listeners.add(fn);
      queueMicrotask(() => fn(latest));
      return () => listeners.delete(fn);
    },
    peers: () => latest,
    leave: () => {
      closed = true;
      ws?.close();
    },
  };
}

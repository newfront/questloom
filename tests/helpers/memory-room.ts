import type { Peer, Presence, Room } from "../../src/net/room";

/**
 * An in-memory presence hub implementing the same Room contract as the real transports
 * (BroadcastChannel, WebSocket server, claude.ai). Delivery is async, like a network.
 */
export function memoryHub() {
  const peers = new Map<string, Peer>();
  const subscribers = new Set<() => void>();
  const broadcast = () => queueMicrotask(() => subscribers.forEach((fn) => fn()));

  function join(id: string): Room {
    peers.set(id, { peer: id, isMe: false, presence: {}, updatedAt: Date.now() });
    const listeners = new Set<(p: Peer[]) => void>();
    const snapshot = () => [...peers.values()].map((p) => ({ ...p, isMe: p.peer === id }));
    const fire = () => {
      const list = snapshot();
      listeners.forEach((fn) => fn(list));
    };
    subscribers.add(fire);
    broadcast();
    return {
      kind: "memory",
      setPresence(patch: Presence) {
        const me = peers.get(id);
        if (!me) return;
        const presence = { ...me.presence };
        for (const [k, v] of Object.entries(patch))
          if (v === null) delete presence[k];
          else presence[k] = structuredClone(v);
        peers.set(id, { ...me, presence, updatedAt: Date.now() });
        broadcast();
      },
      onPeers(fn) {
        listeners.add(fn);
        queueMicrotask(() => fn(snapshot()));
        return () => listeners.delete(fn);
      },
      peers: snapshot,
      leave() {
        peers.delete(id);
        subscribers.delete(fire);
        broadcast();
      },
    };
  }
  return { join };
}

/** Lets queued presence deliveries and the host's 120 ms publish debounce run. */
export const settle = (ms = 160) => new Promise((r) => setTimeout(r, ms));

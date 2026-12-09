import { artifactSampleProvider, serverProvider, serverStatus } from "./core/ai/providers";
import type { LlmProvider } from "./core/ai/types";
import { apiRoom } from "./net/api-room";
import { artifactRoom, broadcastRoom, websocketRoom, type Room } from "./net/room";

/** Reads text aloud: the browser's speech synthesis, or Claude's voice on claude.ai. */
export interface Narrator {
  label: string;
  speak(text: string): void;
  stop(): void;
}

/** What the page can do where it is running. */
export interface Runtime {
  /** "static": any web host or file server; "server": the Questloom server; "claude.ai": an artifact. */
  host: "static" | "server" | "claude.ai";
  /** Writes storylines and narration; null means the offline storyteller. */
  llm: LlmProvider | null;
  narrator: Narrator | null;
  /** Opens the multiplayer room for a table code. */
  openRoom(code: string): Promise<Room>;
}

export interface RuntimeDetection {
  /** Available immediately; works offline. */
  initial: Runtime;
  /** Resolves once the page has probed for claude.ai or the Questloom server. */
  upgraded: Promise<Runtime>;
}

declare global {
  interface Window {
    /** Present when Questloom runs as a claude.ai artifact. */
    claude?: { use(capability: "sample" | "room" | "tts"): Promise<any> };
  }
}

function webSpeechNarrator(): Narrator | null {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return null;
  return {
    label: "Browser voice",
    speak(text) {
      try {
        speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(text);
        u.rate = 1;
        speechSynthesis.speak(u);
      } catch {}
    },
    stop() {
      try {
        speechSynthesis.cancel();
      } catch {}
    },
  };
}
function artifactNarrator(t: {
  speak(text: string, opts: { voice: string }): Promise<unknown>;
  stop(): void;
}): Narrator {
  return {
    label: "Claude voice",
    speak(text) {
      t.speak(text.slice(0, 1900), { voice: "buttery" }).catch(() => undefined);
    },
    stop() {
      try {
        t.stop();
      } catch {}
    },
  };
}
/** Initial runtime (synchronous, offline) plus an upgrade promise that resolves with what the host offers. */
export function detectRuntime(): RuntimeDetection {
  const initial: Runtime = {
    host: "static",
    llm: null,
    narrator: webSpeechNarrator(),
    openRoom: async (code) => broadcastRoom(code),
  };
  const w = window;
  return {
    initial,
    upgraded: (async (): Promise<Runtime> => {
      if (w.claude?.use) {
        const [sample, room, tts] = await Promise.all([
          w.claude.use("sample").catch(() => null),
          w.claude.use("room").catch(() => null),
          w.claude.use("tts").catch(() => null),
        ]);
        return {
          host: "claude.ai",
          llm: sample ? artifactSampleProvider(sample) : null,
          narrator: tts ? artifactNarrator(tts) : webSpeechNarrator(),
          openRoom: async (code) => {
            if (room)
              try {
                return await artifactRoom(room, code);
              } catch {}
            return broadcastRoom(code);
          },
        };
      }
      if (location.protocol.startsWith("http")) {
        const status = await serverStatus();
        if (status.up)
          return {
            host: "server",
            llm: status.llm ? serverProvider("", status.llmLabel) : null,
            narrator: webSpeechNarrator(),
            openRoom: (code) => serverRoom(code, status.rooms),
          };
      }
      return initial;
    })(),
  };
}

/** The game server's rooms (see ServerStatus.rooms), or this browser's if they're unavailable. */
async function serverRoom(code: string, rooms: string | null | undefined): Promise<Room> {
  if (rooms === undefined) return websocketRoom(code);
  if (rooms === "neon" || rooms === "poll")
    try {
      return await apiRoom(code);
    } catch (e) {
      console.warn("[questloom] the game server's rooms are unavailable; using this browser's", e);
    }
  return broadcastRoom(code);
}

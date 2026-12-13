# Questloom

A DnD-like game generator for LLM-driven gaming. Roll a world, a dimension and a villain, and
Questloom weaves a fantasy campaign (5E compatible) that you play together. One shared screen runs
the 2.5D Phaser game, and everyone's phone or laptop is a controller.

Code decides the structure: scenes, XP-budgeted encounters, clues and names. An LLM writes only
the prose, which is validated and repaired against that structure. An offline storyteller is the
fallback, so the game always works.

## Quick start

```sh
npm install
cp .env.example .env.local   # local multiplayer: set QUESTLOOM_DB_PASSWORD (any value) in it
npm run db:up                # Postgres 18 in Docker
npm run dev                  # then open http://localhost:5173/?host
```

Without Docker, skip the middle two lines: everything works, but tables only connect tabs of the
same browser. Credentials live only in git-ignored `.env*` files; the tests make their own
throwaway database with a random password.

| Command | What it does |
|---|---|
| `npm run dev` | Dev server with hot reload, plus the game server's `/api` |
| `npm run dev:neon` | The same, with rooms on Neon Postgres and Neon Realtime (`.env.neon.local`) |
| `npm run db:up` / `db:down` | Start or stop local Postgres 18 (`compose.yaml`, port 54318) |
| `npm run build` | Static site in `dist/`; uses relative URLs, so any static host or sub-folder works |
| `npm test` | Rules, campaign, protocol, skill and game-server tests (seconds; Docker for the last) |
| `npm run test:e2e` | Builds, then plays a whole campaign in headless Chrome: host plus phone (about 2 min) |
| `npm run test:e2e:online` | The same through the game server, the phone in its own browser profile (Docker) |
| `npm run test:e2e:neon` | The same on Neon Postgres and Neon Realtime (`.env.neon.local`) |
| `npm run typecheck` | TypeScript check |

URL parameters: `?host`, `?join=CODE` (join as a player), `?share=SHARE` (load a campaign),
`?speed=2` (animation speed, 0.5–6), and `?art=classic` or `?art=painted` (character art and
backdrops; also a toggle in **Meet the heroes**, remembered for the next game).

`?viewer` opens the backdrop viewer: each painted scene on the stage, with its weather, fog,
lights, aurora and vignette switched on or off, at any time of day or in any dimension, and the
camera panning or held. The URL keeps the view, for example
`?viewer&scene=frostmarch/wilds-night&dim=silver-expanse&off=fog&cam=640`.

## Painted backdrops

With the painted art style, every location of every world has its own painted scene: 64 in all,
one for each of the nine worlds' seven locations, plus Shiverpine Valley at night with the aurora.
Outdoor scenes live in `assets/backdrops/<world>/<location>-<time>/`, at the time each is
usually played (lairs at night, most others by day). Indoor scenes (caves, vaults and the whole
Underreach) have no time: `assets/backdrops/<world>/<location>/`, with a back wall in place of
the sky.

Each scene is one WebP per parallax band, sized to the band: `sky` (1280×720), `far`, `mid` and
`near` (transparent above their outline), `ground` (from the horizon down) and `fg` (props in
front of the party), plus light painted on black (`aurora`) that the stage screen-blends over the
sky. `src/game/render/painted.ts` picks the location's own scene; other times of day and the
dimensions are color-graded from the painting (indoors, only the dimension). Weather, fog,
lights and the vignette stay the engine's, on top. Indoors, rain, snow and leaves stay outside,
and the scene is lit like a dark one.

## Where it runs

| Runtime | Story writer | Multiplayer rooms | Voice |
|---|---|---|---|
| Any static host (`dist/`) | Offline storyteller | Same browser only (BroadcastChannel) | Browser speech |
| Vercel, or `npm run dev` / `preview` | Claude through Neon AI Gateway when configured, else offline | Game server: Postgres, with Neon Realtime when configured | Browser speech |
| claude.ai artifact | Claude, on the viewer's account | claude.ai rooms | Claude voice |

The page detects its runtime at load (`src/runtime.ts`) by asking `GET /api/health`. Remote play
needs the game server, so deploy to Vercel (below) and share that URL.

## Multiplayer server

The game server is three Vercel functions (`api/health.ts`, `api/room.ts`, `api/llm.ts`) around one handler
(`server/api.ts`); `npm run dev` serves the same handler through a Vite plugin. Room state is one
Postgres table, `questloom_room_peers`, created on first use: a row per peer holding its latest
presence JSON.

- **Writes:** each browser saves its presence with `POST /api/room`, one request in flight at a
  time, plus a heartbeat every 20 s. A peer quiet for 90 s is dropped, and closing the tab drops it
  at once.
- **Reads:** with Neon Realtime, each browser subscribes to its room's rows
  (`select peer, presence … where room = $1`). The server seals that query into a 60-second
  capability, and the browser renews it 10 s before it expires. Without Realtime, or whenever
  Realtime has not been live for 8 s, the browser polls `/api/room` instead (every 0.7 s), and
  retries Realtime with backoff.
- **Trust:** the table code is the invitation. The server hands each peer a random ID and an HMAC
  token, so nobody can write another peer's presence (the host's view included). Sealed queries
  cover only their own room, the Realtime secret never leaves the server, and Realtime only
  accepts browsers from its allowed origins. There is no rate limiting on rooms yet.

Configuration is environment variables only (`.env.example`), so a release can point at any Neon
project:

| Variable | |
|---|---|
| `DATABASE_URL` | Postgres for rooms: local Docker, or Neon's pooled connection string |
| `NEON_REALTIME_URL`, `NEON_REALTIME_SECRET` | Push updates through Neon Realtime (same Neon branch) |
| `NEON_REALTIME_DB` | Optional: database named in sealed queries (default: from `DATABASE_URL`) |
| `QUESTLOOM_ROOM_SECRET` | Optional: signs peer tokens (default: derived from the secrets above) |
| `NEON_AI_GATEWAY_BASE_URL`, `NEON_AI_GATEWAY_TOKEN` | Story writing through Neon AI Gateway (below) |
| `QUESTLOOM_LLM_MODEL`, `QUESTLOOM_LLM_QUICK_MODEL` | Optional: catalog models for storylines (default `claude-sonnet-5-5`) and quick work (default `claude-haiku-5-5`) |

**Neon:** Realtime (beta, free during the beta) needs Postgres 18 in `aws-us-east-1`, `us-east-2`,
`eu-central-1` or `ap-southeast-1`. Enabling it permanently turns on logical replication for the
project, so use a project of its own. Then `npx neon@latest env pull --service postgres --service
realtime --file .env.neon.local` writes the three variables. List every origin that browsers load
the game from (the Vercel domain, `http://localhost:5174`, …) in the Realtime allowed origins.

**Vercel:** import the repository (the Vite preset; `vercel.json` pins functions to `iad1`, next
to Neon's `us-east-1`), set the variables above for Production, and add the deployment's domain to
the Realtime allowed origins.

**Analytics:** `src/main.ts` loads Vercel Web Analytics (page views only). Turn it on in the
project's Analytics tab; until then, and on other hosts, the script just fails to load. Table and
campaign codes are blanked from the URLs it records, and in `npm run dev` it only logs to the
console.

## Story writing (Neon AI Gateway)

With a gateway credential, `POST /api/llm` (`api/llm.ts`) writes storylines, narrates rolls and
turns players' ideas into options, so the host screen shows the model instead of "Offline
storyteller". It calls the gateway's OpenAI-compatible chat completions (`/v1/chat/completions`),
so any model in [the catalog](https://neon.com/models) works: set `QUESTLOOM_LLM_MODEL` (storylines)
and `QUESTLOOM_LLM_QUICK_MODEL` (narration and ideas) to swap them. It asks for JSON structured
output, and retries without it for models that don't take a schema; the game validates and
repairs the reply either way. If the gateway fails, the offline storyteller takes over.

- **Guardrails:** `/api/llm` only accepts the game's own system prompts (`skills/*/SKILL.md`),
  caps request size and output tokens, and, with `DATABASE_URL` set, limits calls per visitor
  (hashed IP) and per day: 6 storylines per visitor per 10 minutes and 60 a day, 60 quick calls per
  visitor per 10 minutes and 1,500 a day (`CALL_LIMITS` in `server/llm.ts`). The gateway adds its
  own per-minute token limits and a daily spend cap ($20 by default), and answers 429 past them.
- **Local:** `npx neon@latest env pull --project-id <project-id> --service ai-gateway --file
  .env.neon.local`, then `npm run dev:neon`. The dev server logs which models it uses.
- **Production:** create a named credential for Vercel (the Neon Console's **Settings** >
  **Credentials**, scope `ai_gateway:invoke`, or `npx neon@latest credentials create --scope
  ai_gateway:invoke --name questloom-vercel`), and set it as `NEON_AI_GATEWAY_TOKEN`, with the
  branch's `NEON_AI_GATEWAY_BASE_URL`, for Production. Rotate or revoke it on its own, without
  touching your local credential.

## How a session plays

Campaign Designer (lobby) → weaving → briefing → scenes → epilogue.

- **Scenes:** players vote on an approach, then the best-suited hero rolls a skill check. The d20
  rolls on the big screen, and the result (on the TV and the phones) appears when it lands.
  Failures tick the doom clock; successes find clues.
- **Fights:** turn-based. Heroes plan, then each side resolves; enemy intents are shown before you
  commit. While you pick a target, the valid ones glow (hover one to single it out), and every
  attack roll and save shows its d20.
- **The boss:** sized to the party, with phases, legendary actions and summons. At 3 doom the
  villain gains a minion; at full doom the villain ambushes you. Find two of the three lair clues
  and you ambush the villain instead.

Heroes nobody claims are played from the host screen, or by autopilot.

**Real dice.** A player who'd rather roll their own d20 turns on **🎲 Real dice** on their phone.
Their hero's skill checks then wait for them, and a 1–20 pad comes up to tap the number they
rolled. With advantage or disadvantage, they roll two and keep the higher or lower. In fights,
after picking an action and a target, they tap in one d20 per attack roll. Advantage isn't known
until the attack lands, so the game rolls the second die then. The host screen has the same
toggle for the heroes it plays. A roll is never stuck on one person: **Let the game roll** on the
phone and **Roll for them** on the host screen hand it to the digital dice. Damage, saving throws
and initiative stay digital.

## Layout

```
api/           Vercel functions: /api/health, /api/room, /api/llm
server/        the game server: HTTP API, Postgres rooms, Neon Realtime sealing, AI Gateway, Vite plugin
src/core/      deterministic engine, no browser APIs (runs in Node tests)
  campaign/    seed → blueprint → storyline (offline grammar, schema, digest, validator)
  rules/       SRD 5.2.1 dice, checks, statuses, encounter budgets, CombatEngine
  data/        classes, species, heroes, monsters, bosses, factions, worlds, dimensions, story
  ai/          LLM providers, the weaver (prompting + repair), bundled skills
src/session/   HostSession (game state machine), HostView builder, TableHost (players)
src/net/       Room interface + transports (game server, BroadcastChannel, claude.ai), wire protocol
src/game/      Phaser 4: StageScene, actors, backdrops, atmosphere
src/ui/        host screen, phone controller, gallery, backdrop viewer (DOM)
skills/        campaign-weaver and table-narrator prompts (Agent Skills format)
assets/        character art: gouache/ (painted 2× WebP, the default) and characters/ (classic SVG);
               backdrops/ (painted parallax layers per world and scene)
tests/         Vitest suites, plus e2e/smoke.mjs and e2e/online.mjs
docs/          recovery notes
```

## Multiplayer protocol

The host is authoritative, and sync works through presence. The host publishes
`{ h: HostView }`, a compact snapshot capped at about 3.9 KB. Each phone publishes
`{ p: PlayerPresence }`: name, hero claim, ready flag, vote, real-dice flag, and sequence-numbered
commands (actions with any hand-rolled d20s, and the d20 for a check in `HostView.ask`). Any
backend that implements `Room` (`src/net/room.ts`) can carry a game.
`tests/helpers/memory-room.ts` is a reference implementation, and `tests/protocol.test.ts`
exercises the whole flow against it. The game server's transport is `src/net/api-room.ts`;
`tests/api-room.test.ts` runs it against the real handler and Postgres.

## Balance

Campaign win rates in simulation: 100 campaigns per cell, autopilot heroes, the first approach in
every scene.

| Heroes | L1 | L2 | L3 | L4 | L5 |
|---|---|---|---|---|---|
| 2 | 76% | 59% | 68% | 81% | 85% |
| 3 | 76% | 68% | 85% | 73% | 71% |
| 4 | 73% | 85% | 85% | 77% | 83% |
| 5 | 88% | 97% | 90% | 97% | 95% |

The target is about 3 in 4 for every party size. XP budgets alone made small parties far too
hard: 2 heroes won 12–28% and 3 heroes 38–67%. Swarms like goblins focus-fire, and bosses keep
their full minions, summons and legendary actions. Parties of two or three now get smaller
encounter budgets, one boss minion, fewer summons and, for two heroes, a legendary action about
every other round. These are the `PARTY_SIZE_FACTOR` tables in `src/core/rules/scaling.ts`.
Four or more heroes play exactly as before; five is the easy end.

## Roadmap

1. **Remote-play view:** stream the host screen over the call, or give each player a spectator
   stage.
2. **Rate limits and reconnects:** per-IP limits on `/api/room` (Vercel Firewall), and keeping a
   phone's hero across a page reload.
3. **Phaser-first game:** real scenes, in-canvas combat UI, keyboard and gamepad input, audio.

## License

Code: Apache-2.0 (`LICENSE`). Content attributions (SRD 5.2.1, monster tables, art, Phaser):
`NOTICE.md`. Questloom is not affiliated with or endorsed by Wizards of the Coast.

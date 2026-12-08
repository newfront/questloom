# How this source was recovered

On 2026-12-01 the repo held only a compiled build of Questloom (`loom/`, shared over Slack); the
original project lives elsewhere. The build was unminified and kept each module's source path as a
comment (`// src/core/rules/combat.ts`), so the source tree was rebuilt mechanically rather than by
hand. The build was removed from the repo once the checks below passed; it was never committed.

## Method

1. Split the four bundle chunks at their module markers (46 modules) and resolved every
   cross-module identifier with scope analysis (Babel) to regenerate `import`/`export` statements.
2. Undid bundler artifacts: collision suffixes (`cap$1` → `cap`), `void 0` → `undefined`,
   `9e3` → `9000`, decimal colors → hex in `src/game/`, top-level `var` → `const`/`let`,
   class expressions → class declarations, and `/* @__PURE__ */` annotations.
3. Restored Vite idioms: `import.meta.glob` for the character art, `?raw` imports for the skill
   prompts, and dynamic `import()` for the host and player screens.
4. Replaced the CDN Phaser global (`src/phaser-global.ts`) with the `phaser` npm package, so the
   game works offline and from any host.
5. Added TypeScript types where the build had none, focused on the seams: rooms and the wire
   protocol (`src/net/`), the session and host view (`src/session/`), the runtime, the stage API
   and art. `tsconfig.json` is non-strict for now.
6. Formatted with Prettier.

Two layout choices are inferred, not recovered: `HostSession` sat in the `src/core/factory.ts`
segment of the bundle and now has its own file (`src/session/host-session.ts`), and the shared
protocol chunk had no path marker, so it became `src/net/protocol.ts`.

## Verification

- **Same program.** Rebuilt unminified with the same toolchain (Vite 8), the recovered source
  produces code identical to the original bundle for 45 of 46 modules, after normalizing chunk
  hashes and bundler rename suffixes. The 46th is the Phaser CDN shim, replaced on purpose.
- **Same art.** The SVGs get the same content hashes as in the original build.
- **Plays.** `npm test` plays hundreds of campaigns headlessly and exercises the multiplayer
  protocol; `npm run test:e2e` plays a whole campaign in Chrome from a static sub-folder build,
  with a phone voting and taking combat turns.

## Not in the build (rewrite, or retrieve from the original project)

- The optional server (`npm run server`): `GET /api/health` → `{ ok, llm }`, `POST /api/llm`
  (holds the Anthropic API key; body `{ system, user, tier, schema, maxTokens }` → `{ text }`), and
  a presence relay at `WebSocket /ws?room=…`. The client side of all three is in
  `src/core/ai/providers.ts` and `src/net/room.ts`. Rooms and `/api/health` have since been
  rebuilt differently, as Vercel functions on Postgres and Neon Realtime (`server/`, `api/`;
  `/api/health` now also reports `rooms`). `/api/llm` and the `/ws` relay have not; the page still
  uses `/ws` if a server reports no `rooms` field, as the original did.
- `tests/rules.test.ts`, the original balance simulation (see `tests/campaign.test.ts` instead).
- `docs/art-style-guide.md`, referenced by `src/styles.css`.
- The original `NOTICE.md` (rewritten; the art credit needs the artist's name).
- Type-only modules and all type annotations (erased by the compiler).
- Anything tree-shaking removed, such as unused exports.

The skill reference files (`skills/campaign-weaver/references/`) were regenerated from code and are
kept in sync by `tests/skills.test.ts`.

If the original project can be exported later, diffing it against this tree will recover the types
and the items above.

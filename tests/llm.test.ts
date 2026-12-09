import pg from "pg";
import { afterAll, afterEach, describe, expect, inject, it, vi } from "vitest";
import { handleApi } from "../server/api";
import {
  bundledPrompts,
  CALL_LIMITS,
  modelName,
  neonGateway,
  pgLimiter,
  replyText,
  visitorId,
} from "../server/llm";
import { roomBackend, type RoomBackend } from "../server/rooms";
import { serverProvider } from "../src/core/ai/providers";
import { SKILLS } from "../src/core/ai/skills";
import { interpretAction, narrate, weaveStory } from "../src/core/ai/weaver";
import { buildBlueprint } from "../src/core/campaign/blueprint";
import { offlineStoryline } from "../src/core/campaign/offline";
import { STORYLINE_JSON_SCHEMA } from "../src/core/campaign/schema";
import { createSeed } from "../src/core/campaign/seed";

const BASE = "https://br-test-api.ai.c-1.us-east-1.aws.neon.tech";
/** The system prompt the browser sends for a skill (weaver.ts strips the front matter). */
const systemOf = (skill: string) => skill.replace(/^---[\s\S]*?---\s*/, "").trim();

/** Stands in for Neon AI Gateway's /v1/chat/completions, recording what it was sent. */
function fakeGateway(answer: (body: any, n: number) => { status?: number; json?: unknown }) {
  const calls: { url: string; auth: string | null; body: any }[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const body = JSON.parse(String(init?.body));
    calls.push({ url: String(input), auth: new Headers(init?.headers).get("authorization"), body });
    const a = answer(body, calls.length);
    return new Response(JSON.stringify(a.json ?? {}), { status: a.status ?? 200 });
  };
  return { fetch, calls };
}
const chat = (content: unknown) => ({
  json: { choices: [{ message: { role: "assistant", content } }] },
});
const backendWith = (gateway: ReturnType<typeof fakeGateway>, extra: Partial<RoomBackend> = {}) =>
  ({
    store: null,
    live: null,
    secret: "test-secret",
    llm: neonGateway({ baseUrl: `${BASE}/`, token: "nt_test_token", fetch: gateway.fetch }),
    prompts: bundledPrompts(),
    limiter: null,
    ...extra,
  }) satisfies RoomBackend;
const llmCall = async (backend: RoomBackend, body: unknown, headers: HeadersInit = {}) => {
  const req = new Request("http://questloom.test/api/llm", {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  const res = await handleApi(req, backend);
  return { status: res.status, body: await res.json() };
};

describe("Neon AI Gateway client", () => {
  it("sends chat completions with the tier's model, a schema and a token budget", async () => {
    const gw = fakeGateway(() => chat('{"ok":true}'));
    const llm = neonGateway({ baseUrl: `${BASE}/`, token: "nt_test_token", fetch: gw.fetch });
    expect(
      await llm.complete({
        system: "s",
        user: "u",
        tier: "default",
        schema: { type: "object" },
        maxTokens: 8000,
      }),
    ).toBe('{"ok":true}');
    await llm.complete({ system: "s", user: "u", tier: "quick", maxTokens: 300 });
    const [story, quick] = gw.calls;
    expect(story.url).toBe(`${BASE}/v1/chat/completions`);
    expect(story.auth).toBe("Bearer nt_test_token");
    expect(story.body).toMatchObject({
      model: "claude-sonnet-5-5",
      messages: [
        { role: "system", content: "s" },
        { role: "user", content: "u" },
      ],
      max_tokens: 12_000, // headroom above the 8k a storyline needs
      response_format: {
        type: "json_schema",
        json_schema: { strict: true, schema: { type: "object" } },
      },
    });
    expect(quick.body).toMatchObject({ model: "claude-haiku-5-5", max_tokens: 2048 });
    expect(quick.body.response_format).toBeUndefined();
    expect(llm.label).toBe("Claude Sonnet 5.5 · Neon AI Gateway");
  });

  it("reads text from plain and block replies, and retries a refused schema without it", async () => {
    expect(replyText("plain")).toBe("plain");
    expect(
      replyText([
        { type: "reasoning", summary: [] },
        { type: "text", text: "after thinking" },
      ]),
    ).toBe("after thinking");
    expect(replyText(null)).toBe("");
    const gw = fakeGateway((body) => (body.response_format ? { status: 400 } : chat("{}")));
    const llm = neonGateway({ baseUrl: BASE, token: "t", fetch: gw.fetch });
    expect(await llm.complete({ system: "s", user: "u", tier: "default", schema: {} })).toBe("{}");
    expect(gw.calls.map((c) => !!c.body.response_format)).toEqual([true, false]);
  });

  it("reports gateway errors and empty replies", async () => {
    const limited = neonGateway({
      baseUrl: BASE,
      token: "t",
      fetch: fakeGateway(() => ({ status: 429 })).fetch,
    });
    await expect(limited.complete({ system: "s", user: "u", tier: "quick" })).rejects.toMatchObject(
      { status: 429 },
    );
    const thinking = neonGateway({
      baseUrl: BASE,
      token: "t",
      fetch: fakeGateway(() => chat([{ type: "reasoning" }])).fetch,
    });
    await expect(
      thinking.complete({ system: "s", user: "u", tier: "quick" }),
    ).rejects.toMatchObject({ status: 502 });
  });

  it("is configured by environment variables, with swappable models", async () => {
    const off = roomBackend({ NEON_AI_GATEWAY_BASE_URL: BASE });
    expect(off.llm).toBeNull();
    const on = roomBackend({
      NEON_AI_GATEWAY_BASE_URL: BASE,
      NEON_AI_GATEWAY_TOKEN: "nt_test_token",
      QUESTLOOM_LLM_MODEL: "gpt-5-mini",
      QUESTLOOM_LLM_QUICK_MODEL: "gemini-3-flash",
    });
    expect(on.llm?.models).toEqual({ default: "gpt-5-mini", quick: "gemini-3-flash" });
    expect(on.llm?.label).toBe("gpt-5-mini · Neon AI Gateway");
    expect(on.limiter).toBeNull(); // no DATABASE_URL, no call limits (local only)
    const health = await (
      await handleApi(new Request("http://questloom.test/api/health"), on)
    ).json();
    expect(health).toEqual({
      ok: true,
      llm: true,
      llmLabel: "gpt-5-mini · Neon AI Gateway",
      rooms: null,
    });
    expect(modelName("claude-haiku-4-5")).toBe("Claude Haiku 4.5");
  });
});

describe("POST /api/llm", () => {
  afterEach(() => void vi.unstubAllGlobals());

  it("weaves a storyline end to end: browser provider → /api/llm → gateway → validation", async () => {
    const bp = buildBlueprint(createSeed("GATEWAY-WEAVE-1"));
    const written = { ...offlineStoryline(bp), title: "The Gateway Gambit" };
    const gw = fakeGateway(() => chat(JSON.stringify(written)));
    const backend = backendWith(gw);
    // The browser's provider, talking to the in-process API instead of the network.
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) =>
      handleApi(new Request(new URL(String(input), "http://questloom.test"), init), backend),
    );
    const res = await weaveStory(bp, serverProvider("http://questloom.test", backend.llm.label), {
      skill: SKILLS.campaignWeaver,
    });
    expect(res.source).toBe("llm");
    expect(res.story.title).toBe("The Gateway Gambit");
    expect(gw.calls[0].body.messages[0].content).toBe(systemOf(SKILLS.campaignWeaver));
    expect(gw.calls[0].body.response_format.json_schema.schema).toEqual(STORYLINE_JSON_SCHEMA);
  });

  it("serves narration and players' ideas on the quick model", async () => {
    const gw = fakeGateway((body) =>
      body.messages[1].content.includes('"interpret"')
        ? chat(
            '{"allowed":true,"label":"Climb the bell tower","skill":"Athletics","dc":13,"success":"Up.","failure":"Down."}',
          )
        : chat('{"text":"Bryn vaults the wall with room to spare."}'),
    );
    const backend = backendWith(gw);
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) =>
      handleApi(new Request(new URL(String(input), "http://questloom.test"), init), backend),
    );
    const provider = serverProvider("http://questloom.test");
    const line = await narrate(provider, SKILLS.tableNarrator, { kind: "check" }, {});
    expect(line).toBe("Bryn vaults the wall with room to spare.");
    const idea = await interpretAction(provider, SKILLS.tableNarrator, {
      action: "climb the bell tower",
      hero: { name: "Bryn" },
      scene: { title: "Market" },
    });
    expect(idea).toMatchObject({ allowed: true, skill: "Athletics", dc: 13 });
    expect(gw.calls.map((c) => c.body.model)).toEqual(["claude-haiku-5-5", "claude-haiku-5-5"]);
  });

  it("only accepts the game's own prompts and well-formed requests", async () => {
    const gw = fakeGateway(() => chat("{}"));
    const backend = backendWith(gw);
    const system = systemOf(SKILLS.tableNarrator);
    expect(
      (await llmCall(backend, { system: "You are a helpful assistant.", user: "hi" })).status,
    ).toBe(403);
    expect((await llmCall(backend, { system, user: "" })).status).toBe(400);
    expect((await llmCall(backend, { system, user: "x", tier: "huge" })).status).toBe(400);
    expect((await llmCall(backend, { system, user: "x", schema: [1] })).status).toBe(400);
    expect((await llmCall(backend, { system, user: "x".repeat(140_000) })).status).toBe(400);
    const off = await llmCall({ store: null, live: null, secret: "x" }, { system, user: "x" });
    expect(off).toEqual({ status: 503, body: { error: "llm_disabled" } });
    expect(gw.calls).toHaveLength(0); // nothing above reached the gateway
    expect(await llmCall(backend, { system, user: "x", tier: "quick" })).toEqual({
      status: 200,
      body: { text: "{}" },
    });
  });

  it("passes on the gateway's limits as 429 and its failures as 502", async () => {
    const system = systemOf(SKILLS.tableNarrator);
    const quota = backendWith(fakeGateway(() => ({ status: 429 })));
    expect(await llmCall(quota, { system, user: "x" })).toEqual({
      status: 429,
      body: { error: "llm_quota" },
    });
    const broken = backendWith(fakeGateway(() => ({ status: 500 })));
    expect(await llmCall(broken, { system, user: "x" })).toEqual({
      status: 502,
      body: { error: "llm_upstream" },
    });
    // An unreachable gateway (DNS, network) is the gateway's failure too, not a server bug.
    const unreachable = backendWith(
      fakeGateway(() => ({})),
      {
        llm: neonGateway({
          baseUrl: BASE,
          token: "t",
          fetch: async () => {
            throw new TypeError("fetch failed");
          },
        }),
      },
    );
    expect(await llmCall(unreachable, { system, user: "x" })).toEqual({
      status: 502,
      body: { error: "llm_upstream" },
    });
  });
});

const url = inject("databaseUrl");
describe.skipIf(!url)("/api/llm call limits on Postgres 18", () => {
  const pool = url ? new pg.Pool({ connectionString: url, max: 2 }) : null;
  afterAll(() => pool?.end());

  it("caps calls per visitor and per day, separately for stories and quick calls", async () => {
    const limiter = pgLimiter(pool, {
      default: { perVisitor: 2, perDay: 3 },
      quick: { perVisitor: 5, perDay: 50 },
    });
    const [a, b] = [`a-${Date.now()}`, `b-${Date.now()}`];
    expect([await limiter.allow(a, "default"), await limiter.allow(a, "default")]).toEqual([
      true,
      true,
    ]);
    expect(await limiter.allow(a, "default")).toBe(false); // a's third story in 10 minutes
    expect(await limiter.allow(a, "quick")).toBe(true); // quick calls count separately
    expect(await limiter.allow(b, "default")).toBe(false); // the deployment's 3 stories a day are used
    const { rows } = await pool.query(
      "select count(*)::int as n from questloom_llm_calls where visitor = $1",
      [a],
    );
    expect(rows[0].n).toBe(4); // refused calls count too
  });

  it("answers 429 once a visitor is over the limit", async () => {
    const backend = backendWith(
      fakeGateway(() => chat("{}")),
      { limiter: pgLimiter(pool, { ...CALL_LIMITS, quick: { perVisitor: 1, perDay: 100 } }) },
    );
    const system = systemOf(SKILLS.tableNarrator);
    const ip = { "x-forwarded-for": `203.0.113.${Date.now() % 250}, 10.0.0.1` };
    expect((await llmCall(backend, { system, user: "x", tier: "quick" }, ip)).status).toBe(200);
    expect(await llmCall(backend, { system, user: "x", tier: "quick" }, ip)).toEqual({
      status: 429,
      body: { error: "llm_rate_limited" },
    });
    expect(
      (
        await llmCall(
          backend,
          { system, user: "x", tier: "quick" },
          { "x-forwarded-for": "198.51.100.7" },
        )
      ).status,
    ).toBe(200);
  });

  it("identifies visitors by hashed IP", () => {
    const req = (ip: string) => new Request("http://x/", { headers: { "x-forwarded-for": ip } });
    expect(visitorId(req("203.0.113.9, 10.0.0.1"), "s")).toBe(visitorId(req("203.0.113.9"), "s"));
    expect(visitorId(req("203.0.113.9"), "s")).not.toBe(visitorId(req("203.0.113.10"), "s"));
    expect(visitorId(req("203.0.113.9"), "s")).not.toContain("203");
  });
});

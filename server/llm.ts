// Story writing for POST /api/llm, through Neon AI Gateway. One Neon credential reaches every
// model in the gateway's catalog over its OpenAI-compatible chat completions endpoint, so
// swapping models (Claude, GPT, Gemini, …) is configuration, not code. See .env.example.
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import type pg from "pg";

/** "default" writes storylines; "quick" narrates rolls and reads players' ideas. */
export type Tier = "default" | "quick";

export interface CompleteRequest {
  system: string;
  user: string;
  tier: Tier;
  /** A JSON Schema for the reply; sent as structured output where the model supports it. */
  schema?: object;
  maxTokens?: number;
}

export interface LlmGateway {
  /** Shown on the host screen, for example "Claude Sonnet 5.5 · Neon AI Gateway". */
  label: string;
  models: Record<Tier, string>;
  complete(req: CompleteRequest): Promise<string>;
}

export class GatewayError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Catalog models used unless QUESTLOOM_LLM_MODEL / QUESTLOOM_LLM_QUICK_MODEL say otherwise. */
export const DEFAULT_MODELS: Record<Tier, string> = {
  default: "claude-sonnet-5-5",
  quick: "claude-haiku-5-5",
};

/**
 * Output budgets. Reasoning models can think before answering, so short replies get room for
 * that (an answer cut off mid-thought has no text at all), and storylines get headroom above
 * the ~8k tokens they need. Only the tokens a model actually writes are billed.
 */
const MIN_TOKENS: Record<Tier, number> = { default: 12_000, quick: 2_048 };
const MAX_TOKENS = 16_000;
/** Vercel functions get 300 s by default: answer before that. */
const TIMEOUT_MS: Record<Tier, number> = { default: 270_000, quick: 30_000 };

/** "claude-sonnet-5-5" → "Claude Sonnet 5.5"; other catalog IDs are shown as they are. */
export function modelName(id: string) {
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d+))?$/.exec(id);
  if (!m) return id;
  const family = m[1].charAt(0).toUpperCase() + m[1].slice(1);
  return `Claude ${family} ${m[2]}${m[3] ? `.${m[3]}` : ""}`;
}

/**
 * The reply's text. Most models answer with a string; some (Claude models that reason, a few
 * Gemini models) answer with an array of typed blocks, of which only the text blocks count.
 */
export function replyText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((b) => b && b.type === "text" && typeof b.text === "string")
    .map((b) => b.text)
    .join("");
}

export function neonGateway(opts: {
  /** The branch's bare gateway host (NEON_AI_GATEWAY_BASE_URL), without a path. */
  baseUrl: string;
  token: string;
  models?: Partial<Record<Tier, string>>;
  fetch?: typeof fetch;
}): LlmGateway {
  const models = { ...DEFAULT_MODELS };
  for (const tier of ["default", "quick"] as const)
    if (opts.models?.[tier]) models[tier] = opts.models[tier];
  const url = `${opts.baseUrl.replace(/\/+$/, "")}/v1/chat/completions`;
  const doFetch = opts.fetch ?? globalThis.fetch.bind(globalThis);
  const post = (body: Record<string, unknown>, tier: Tier) =>
    doFetch(url, {
      method: "POST",
      headers: { authorization: `Bearer ${opts.token}`, "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS[tier]),
    });
  return {
    label: `${modelName(models.default)} · Neon AI Gateway`,
    models,
    async complete(req) {
      const body: Record<string, unknown> = {
        model: models[req.tier],
        messages: [
          { role: "system", content: req.system },
          { role: "user", content: req.user },
        ],
        max_tokens: Math.min(MAX_TOKENS, Math.max(MIN_TOKENS[req.tier], req.maxTokens ?? 0)),
      };
      if (req.schema)
        body.response_format = {
          type: "json_schema",
          json_schema: { name: "questloom_reply", strict: true, schema: req.schema },
        };
      let res = await post(body, req.tier);
      // Not every catalog model takes a schema. The prompt asks for JSON anyway, and the game
      // validates (and if needed repairs) whatever comes back.
      if (res.status === 400 && body.response_format) {
        delete body.response_format;
        res = await post(body, req.tier);
      }
      if (!res.ok) {
        const detail = (await res.text().catch(() => "")).slice(0, 300);
        throw new GatewayError(res.status, `AI Gateway answered HTTP ${res.status}: ${detail}`);
      }
      const data = await res.json();
      const text = replyText(data?.choices?.[0]?.message?.content).trim();
      if (!text) throw new GatewayError(502, "the model returned no text");
      return text;
    },
  };
}

/** The skill files the browser sends as system prompts, without front matter (see weaver.ts). */
const SKILL_FILES = [
  new URL("../skills/campaign-weaver/SKILL.md", import.meta.url),
  new URL("../skills/table-narrator/SKILL.md", import.meta.url),
];
/** The only system prompts /api/llm accepts, so it can't be used as a general-purpose LLM. */
export const bundledPrompts = () =>
  new Set(
    SKILL_FILES.map((file) =>
      readFileSync(file, "utf8")
        .replace(/^---[\s\S]*?---\s*/, "")
        .trim(),
    ),
  );

/** Caps on /api/llm calls: per visitor (hashed IP) per 10 minutes, and per deployment per day. */
export interface CallLimiter {
  allow(visitor: string, tier: Tier): Promise<boolean>;
}
export const CALL_LIMITS: Record<Tier, { perVisitor: number; perDay: number }> = {
  default: { perVisitor: 6, perDay: 60 },
  quick: { perVisitor: 60, perDay: 1500 },
};

/** One transaction under the same advisory lock as the rooms' schema (see SCHEMA_LOCK). */
const LIMITER_SCHEMA = `select pg_advisory_xact_lock(hashtext('questloom-schema'));
create table if not exists questloom_llm_calls (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  visitor text not null,
  tier text not null
);
create index if not exists questloom_llm_calls_visitor on questloom_llm_calls (visitor, tier, at);
create index if not exists questloom_llm_calls_at on questloom_llm_calls (at);`;

/** Counts calls in Postgres (the table has a primary key, as logical replication requires). */
export function pgLimiter(pool: pg.Pool, limits = CALL_LIMITS): CallLimiter {
  let schema: Promise<unknown> | null = null;
  return {
    async allow(visitor, tier) {
      schema ??= pool.query(LIMITER_SCHEMA).catch((e) => {
        schema = null;
        throw e;
      });
      await schema;
      // Counts exclude this call (same snapshot as the insert); refused calls count too.
      const { rows } = await pool.query(
        `with old as (delete from questloom_llm_calls where at < now() - interval '2 days'),
              ins as (insert into questloom_llm_calls (visitor, tier) values ($1, $2))
         select
           (select count(*) from questloom_llm_calls
             where visitor = $1 and tier = $2 and at > now() - interval '10 minutes')::int as recent,
           (select count(*) from questloom_llm_calls
             where tier = $2 and at > now() - interval '1 day')::int as today`,
        [visitor, tier],
      );
      return rows[0].recent < limits[tier].perVisitor && rows[0].today < limits[tier].perDay;
    },
  };
}

/** A visitor's hashed IP (Vercel sets x-forwarded-for); the raw address is never stored. */
export function visitorId(request: Request, secret: string) {
  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip") ||
    "local";
  return createHmac("sha256", secret).update(`visitor\n${ip}`).digest("base64url").slice(0, 22);
}

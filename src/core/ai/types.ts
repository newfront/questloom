/** A model-size hint; each provider maps it to a concrete model ("default" for storylines). */
export type ModelTier = string;

/** One completion request. `schema` asks for JSON structured output where the provider supports it. */
export interface LlmRequest {
  system: string;
  user: string;
  tier?: ModelTier;
  schema?: object;
  maxTokens?: number;
  signal?: AbortSignal;
  /** Progress callback with the text received so far. */
  onText?: (text: string) => void;
}

/** Anything that can write for Questloom: Claude on claude.ai, the Questloom server, or another backend. */
export interface LlmProvider {
  id: string;
  label: string;
  complete(req: LlmRequest): Promise<string>;
}

export class ProviderError extends Error {
  code: string;
  partial: string | undefined;
  constructor(code: string, message: string, partial?: string) {
    super(message);
    this.code = code;
    this.partial = partial;
  }
}

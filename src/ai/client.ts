/** What the commands need from a model. Tests use a fake; `anthropic.ts` is the real one. */
export interface AiRequest {
  model: string;
  maxTokens: number;
  system: string;
  user: string;
}

export interface AiReply {
  text: string;
  /** Absent when the provider does not report them. */
  inputTokens?: number;
  outputTokens?: number;
}

/** A failure whose message is safe to show: it holds no key, request or response text. */
export class AiError extends Error {}

export interface AiClient {
  generate(request: AiRequest): Promise<AiReply>;
}

export interface ClientSettings {
  apiKey: string;
  baseURL: string;
}

export type ClientFactory = (settings: ClientSettings) => Promise<AiClient>;

export const DEFAULT_MODEL = "claude-sonnet-5-5";
export const DEFAULT_BASE_URL = "https://api.anthropic.com";

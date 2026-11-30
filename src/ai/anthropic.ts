import type Anthropic from "@anthropic-ai/sdk";
import { AiError, type AiClient, type ClientSettings } from "./client.js";

/**
 * Thinking counts against `max_tokens`, and these models think unless told otherwise, which would use up a
 * small limit. For them thinking is turned off; other models get no setting.
 * https://platform.claude.com/docs/en/build-with-claude/thinking
 */
export function thinkingFor(model: string): Anthropic.ThinkingConfigParam | null {
  if (model === "claude-sonnet-5-5") return { type: "between_tools" };
  if (model === "claude-haiku-5-5") return { type: "disabled" };
  return null;
}

type Sdk = typeof import("@anthropic-ai/sdk");

/** Fixed texts: the message of an API error may repeat parts of the request. */
function describe(sdk: Sdk, error: unknown, model: string): AiError {
  const { default: Client } = sdk;
  if (error instanceof Client.APIConnectionTimeoutError) return new AiError("the request to the API timed out.");
  if (error instanceof Client.APIConnectionError) return new AiError("could not connect to the API (network, proxy or ANTHROPIC_BASE_URL).");
  if (!(error instanceof Client.APIError)) return new AiError("the Anthropic SDK failed before getting an answer.");

  let what = "the API returned an error.";
  if (error instanceof Client.AuthenticationError) what = "the API rejected the key in ANTHROPIC_API_KEY.";
  else if (error instanceof Client.PermissionDeniedError) what = "the key in ANTHROPIC_API_KEY is not allowed to make this request.";
  else if (error instanceof Client.NotFoundError) what = `the API did not find the model "${model}" (check "ai.model").`;
  else if (error instanceof Client.RateLimitError) what = "rate limit or spend limit reached; try again later.";
  else if (error instanceof Client.BadRequestError) what = 'the API rejected the request (check "ai.model", "ai.maxOutputTokens" and your account limits).';
  else if (error instanceof Client.InternalServerError) what = "the API had an internal error or is overloaded; try again later.";

  const safe = (value: unknown) => (typeof value === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(value) ? value : null);
  const details = [
    typeof error.status === "number" ? `status ${error.status}` : null,
    safe(error.type),
    safe(error.requestID),
  ].filter((d) => d !== null);
  return new AiError(details.length > 0 ? `${what} (${details.join(", ")})` : what);
}

/**
 * The client of the official SDK. `fetch` is only passed by tests.
 * The SDK is loaded here so other commands do not pay for it.
 */
export async function createAnthropicClient(settings: ClientSettings, fetch?: typeof globalThis.fetch): Promise<AiClient> {
  const sdk = await import("@anthropic-ai/sdk");
  const silent = () => {};
  const client = new sdk.default({
    apiKey: settings.apiKey,
    authToken: null,
    baseURL: settings.baseURL,
    // ANTHROPIC_LOG=debug would log request bodies (the diff), and tracing could export them.
    logLevel: "off",
    logger: { error: silent, warn: silent, info: silent, debug: silent },
    openTelemetry: false,
    timeout: 120_000,
    ...(fetch ? { fetch } : {}),
  });

  return {
    async generate(request) {
      const thinking = thinkingFor(request.model);
      let message: Anthropic.Message;
      try {
        message = await client.messages.create({
          model: request.model,
          max_tokens: request.maxTokens,
          system: request.system,
          messages: [{ role: "user", content: request.user }],
          ...(thinking ? { thinking } : {}),
        });
      } catch (e) {
        throw describe(sdk, e, request.model);
      }
      if (message.stop_reason === "refusal") {
        const category = message.stop_details?.category;
        const suffix = typeof category === "string" && /^\w+$/.test(category) ? ` (category: ${category})` : "";
        throw new AiError(`the model declined to answer${suffix}. Nothing else was tried.`);
      }
      if (message.stop_reason === "max_tokens") {
        throw new AiError(`the answer was cut at ${request.maxTokens} tokens. Raise "ai.maxOutputTokens" in .engkit.json.`);
      }
      if (message.stop_reason !== "end_turn" && message.stop_reason !== "stop_sequence") {
        throw new AiError("the model stopped without a complete answer.");
      }
      const text = message.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
      return { text, inputTokens: message.usage.input_tokens, outputTokens: message.usage.output_tokens };
    },
  };
}

import { afterEach, describe, expect, it, vi } from "vitest";
import { createAnthropicClient, thinkingFor } from "../../src/ai/anthropic.js";
import { AiError } from "../../src/ai/client.js";
import { KEY } from "./fixtures.js";

// The real SDK with a fake fetch: nothing leaves the machine.

interface Sent {
  url: string;
  headers: Headers;
  body: Record<string, unknown>;
}

function fakeFetch(status: number, body: unknown) {
  const sent: Sent[] = [];
  const fetch = (async (url: unknown, init: RequestInit) => {
    sent.push({ url: String(url), headers: new Headers(init.headers), body: JSON.parse(String(init.body)) });
    return new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json", "request-id": "req_123", "x-should-retry": "false" },
    });
  }) as typeof globalThis.fetch;
  return { sent, fetch };
}

const message = (over: Record<string, unknown> = {}) => ({
  id: "msg_1",
  type: "message",
  role: "assistant",
  model: "claude-sonnet-5-5",
  content: [
    { type: "thinking", thinking: "", signature: "s" },
    { type: "text", text: "feat: x" },
  ],
  stop_reason: "end_turn",
  stop_sequence: null,
  usage: { input_tokens: 5, output_tokens: 2 },
  ...over,
});

const request = { model: "claude-sonnet-5-5", maxTokens: 1024, system: "system text", user: "diff text" };
const settings = { apiKey: KEY, baseURL: "https://api.anthropic.com" };

async function generate(status: number, body: unknown, model = request.model) {
  const { sent, fetch } = fakeFetch(status, body);
  const client = await createAnthropicClient(settings, fetch);
  return { sent, reply: client.generate({ ...request, model }) };
}

afterEach(() => vi.unstubAllEnvs());

describe("Anthropic client", () => {
  it("sends one Messages request with the key, and returns only the text", async () => {
    vi.stubEnv("ANTHROPIC_AUTH_TOKEN", "other-credential");
    const { sent, reply } = await generate(200, message());
    expect(await reply).toEqual({ text: "feat: x", inputTokens: 5, outputTokens: 2 });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toBe("https://api.anthropic.com/v1/messages");
    // the SDK sends the key as a bearer token; the other credential of the environment is never used
    expect(sent[0]!.headers.get("authorization")).toBe(`Bearer ${KEY}`);
    expect(sent[0]!.body).toEqual({
      model: "claude-sonnet-5-5",
      max_tokens: 1024,
      system: "system text",
      messages: [{ role: "user", content: "diff text" }],
      thinking: { type: "between_tools" },
    });
  });

  it("sets thinking only for the models that need it turned off", () => {
    expect(thinkingFor("claude-haiku-5-5")).toEqual({ type: "disabled" });
    for (const model of ["claude-opus-5-5", "claude-fable-5-2", "claude-haiku-4-5"]) expect(thinkingFor(model)).toBeNull();
  });

  it("logs nothing, even with ANTHROPIC_LOG=debug", async () => {
    vi.stubEnv("ANTHROPIC_LOG", "debug");
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    await (await generate(200, message())).reply;
    await expect((await generate(500, {})).reply).rejects.toThrow(AiError);
    for (const spy of spies) {
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    }
  });

  it.each([
    [400, "invalid_request_error", "rejected the request"],
    [401, "authentication_error", "rejected the key"],
    [403, "permission_error", "not allowed"],
    [404, "not_found_error", 'did not find the model "claude-sonnet-5-5"'],
    [429, "rate_limit_error", "rate limit"],
    [529, "overloaded_error", "overloaded"],
  ])("turns status %i into its own text, without what the API echoed", async (status, type, text) => {
    const { reply } = await generate(status, { type: "error", error: { type, message: `echo ${KEY} diff text` } });
    const error = (await reply.catch((e: unknown) => e)) as AiError;
    expect(error).toBeInstanceOf(AiError);
    expect(error.message).toContain(text);
    expect(error.message).toContain(`status ${status}, ${type}, req_123`);
    expect(error.message).not.toContain(KEY);
    expect(error.message).not.toContain("diff text");
    expect(error.cause).toBeUndefined();
  });

  it("reports a connection failure without its cause", async () => {
    const client = await createAnthropicClient(settings, (async () => {
      throw new Error(`socket ${KEY}`);
    }) as typeof globalThis.fetch);
    await expect(client.generate(request)).rejects.toThrow(/^could not connect to the API/);
  }, 20_000);

  it.each([
    [{ stop_reason: "refusal", content: [], stop_details: { type: "refusal", category: "cyber", explanation: "x" } }, "declined to answer (category: cyber)"],
    [{ stop_reason: "max_tokens" }, "cut at 1024 tokens"],
    [{ stop_reason: "model_context_window_exceeded" }, "without a complete answer"],
  ])("fails on %j", async (over, text) => {
    const { reply, sent } = await generate(200, message(over));
    await expect(reply).rejects.toThrow(text);
    expect(sent).toHaveLength(1);
  });
});

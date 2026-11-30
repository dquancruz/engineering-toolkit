import { describe, expect, it } from "vitest";
import { cleanAnswer, neutralizeMentions } from "../../src/ai/output.js";

describe("neutralizeMentions", () => {
  it.each([
    ["thanks @octocat.", "thanks `@octocat`."],
    ["(@org/team-a) and @a, @b", "(`@org/team-a`) and `@a`, `@b`"],
    ["uses @types/node", "uses `@types/node`"],
    ["already `@octocat` and ``a ` @b``", "already `@octocat` and ``a ` @b``"],
    ["mail me@example.com", "mail me@example.com"],
    ["a stray ` then @octocat", "a stray \\` then `@octocat`"],
    ["escaped \\` @octocat \\`", "escaped \\` `@octocat` \\`"],
    ["- one `\n- @octocat `", "- one \\`\n- `@octocat` \\`"],
    ["```\n@inside\n```\n@outside", "```\n@inside\n```\n`@outside`"],
    ["~~~~\n~~~\n@inside\n~~~~\n@outside", "~~~~\n~~~\n@inside\n~~~~\n`@outside`"],
    ["``` not `a` fence @x", "\\`\\`\\` not `a` fence `@x`"],
  ])("%j", (input, expected) => {
    expect(neutralizeMentions(input)).toBe(expected);
  });
});

describe("cleanAnswer", () => {
  it("keeps the fences of a description that has several blocks", () => {
    const text = "```sh\na\n```\ntext\n```sh\nb\n```";
    expect(cleanAnswer(text)).toBe(text);
  });
});

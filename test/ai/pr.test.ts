import { describe, expect, it, vi } from "vitest";
import { git, newRepo } from "../git-helpers.js";
import { FakeAsker } from "../prompt/helpers.js";
import { KEY, fakeToken } from "./fixtures.js";
import { FakeClient, aiRepo, commitAll, fakeGh, prRun, write } from "./helpers.js";

const ANSWER = "Add a greeting\n\n## What\n\nAdds `hello`. Thanks @octocat and @org/team.";

// every test builds git repositories, which is slow on Windows
vi.setConfig({ testTimeout: 30_000 });

/** A feature branch with two commits on top of main. */
function branchRepo(ai?: Record<string, unknown>): string {
  const dir = aiRepo(ai);
  git(dir, ["switch", "-q", "-c", "feature/hello"]);
  commitAll(dir, "feat: add hello\n\nBody of the first commit.", { "hello.ts": "export const hello = 1;\n" });
  commitAll(dir, "build: lock", { "package-lock.json": "lockcontent\n", ".env": "A=envcontent\n" });
  return dir;
}

/** `branchRepo` with a bare "origin" that has main, and the branch unless `push` is false. */
function withRemote(push = true): { dir: string; remote: string } {
  const dir = branchRepo();
  const remote = newRepo();
  git(remote, ["config", "core.bare", "true"]);
  git(dir, ["remote", "add", "origin", remote]);
  git(dir, ["push", "-q", "origin", "main", ...(push ? ["feature/hello"] : [])]);
  return { dir, remote };
}

const yes = () => new FakeAsker({ confirm: () => true });
const remoteRefs = (remote: string) => git(remote, ["for-each-ref", "--format=%(refname) %(objectname)"]);

describe("engkit ai pr", () => {
  it("is off by default", async () => {
    const client = new FakeClient(ANSWER);
    expect((await prRun(aiRepo(null), client)).code).toBe(2);
    expect(client.settings).toEqual([]);
  });

  it("sends commit messages and file names but no diff, and only prints", async () => {
    const client = new FakeClient(ANSWER);
    const r = await prRun(branchRepo(), client, { yes: true });
    expect(r.code).toBe(0);
    const [request] = client.requests;
    expect(request).toMatchObject({ model: "claude-sonnet-5-5", maxTokens: 4096 });
    expect(request!.user).toContain("feature/hello into main");
    expect(request!.user).toContain("feat: add hello\n\nBody of the first commit.");
    expect(request!.user).toContain("hello.ts (+1 -0)");
    expect(request!.user).toContain("package-lock.json (lockfile)");
    for (const hidden of ["export const hello", "lockcontent", "envcontent", ".env"]) expect(request!.user).not.toContain(hidden);
    expect(r.out).toBe("Add a greeting\n\n## What\n\nAdds `hello`. Thanks `@octocat` and `@org/team`.\n");
  });

  it("--with-diff sends the diff with the same exclusions", async () => {
    const client = new FakeClient(ANSWER);
    await prRun(branchRepo(), client, { yes: true, withDiff: true });
    const { user } = client.requests[0]!;
    expect(user).toContain("+export const hello = 1;");
    for (const hidden of ["lockcontent", "envcontent", ".env"]) expect(user).not.toContain(hidden);
  });

  it("--with-diff has the same size limit", async () => {
    const dir = branchRepo({ enabled: true, maxDiffChars: 600 });
    commitAll(dir, "feat: big", { "big.txt": "text\n".repeat(200) });
    expect((await prRun(dir, new FakeClient(ANSWER), { dryRun: true })).code).toBe(0);
    const r = await prRun(dir, new FakeClient(ANSWER), { dryRun: true, withDiff: true });
    expect(r.code).toBe(1);
    expect(r.err).toContain("big.txt");
  });

  it("--with-diff checks the diff for secrets", async () => {
    const dir = branchRepo();
    commitAll(dir, "feat: config", { "c.ts": `const t = "${fakeToken("c")}";\n` });
    const client = new FakeClient(ANSWER);
    expect((await prRun(dir, client, { yes: true, withDiff: true })).code).toBe(1);
    expect(client.settings).toEqual([]);
  });

  it("checks commit messages for secrets", async () => {
    const dir = branchRepo();
    const token = fakeToken("d");
    commitAll(dir, `fix: rotate\n\nold one: ${token}`);
    const client = new FakeClient(ANSWER);
    const r = await prRun(dir, client, { yes: true });
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/message of commit [0-9a-f]{7}, line/);
    expect(r.err).not.toContain(token);
    expect(client.settings).toEqual([]);
  });

  it("takes --base before ai.baseBranch before the default", async () => {
    const dir = branchRepo({ enabled: true, baseBranch: "HEAD~1" });
    const client = new FakeClient(ANSWER);
    await prRun(dir, client, { yes: true });
    expect(client.requests[0]!.user).not.toContain("feat: add hello\n\nBody");
    await prRun(dir, client, { yes: true, base: "main" });
    expect(client.requests[1]!.user).toContain("feat: add hello\n\nBody");
  });

  it.each([
    [{ base: "nope" }, "is not a commit or branch"],
    [{ base: "-x" }, "is not a commit or branch"],
    [{ base: "HEAD" }, "no commits between"],
  ])("rejects %j", async (options, message) => {
    const r = await prRun(branchRepo(), new FakeClient(ANSWER), options);
    expect(r).toMatchObject({ code: 2, err: expect.stringContaining(message) });
  });

  it("dry run sends nothing, even with --create and no remote", async () => {
    const client = new FakeClient(ANSWER);
    const { calls, gh } = fakeGh();
    const r = await prRun(branchRepo(), client, { dryRun: true, create: true }, { gh });
    expect(r.code).toBe(0);
    expect(client.settings).toEqual([]);
    expect(calls).toEqual([]);
  });

  it.each(["", "only a title"])("fails on the answer %j", async (answer) => {
    const r = await prRun(branchRepo(), new FakeClient(answer), { yes: true });
    expect(r).toMatchObject({ code: 1, out: "" });
  });
});

describe("engkit ai pr --create", () => {
  it("creates the pull request after a confirmation, without prompts, push or the key", async () => {
    const { dir, remote } = withRemote();
    const before = remoteRefs(remote);
    const { calls, gh } = fakeGh();
    const asker = yes();
    const r = await prRun(dir, new FakeClient(ANSWER), { create: true, yes: true }, { gh, asker, isTTY: true });
    expect(r.code).toBe(0);
    expect(asker.calls).toMatchObject([{ kind: "confirm", initialValue: false }]);
    expect(calls.map((c) => c.args.slice(0, 2))).toEqual([["pr", "list"], ["pr", "create"]]);
    expect(calls[1]!.args).toEqual(["pr", "create", "--base", "main", "--head", "feature/hello", "--title", "Add a greeting", "--body-file", "-"]);
    expect(calls[1]!.input).toContain("`@octocat`");
    for (const call of calls) {
      expect(call.env["GH_PROMPT_DISABLED"]).toBe("1");
      expect(Object.values(call.env)).not.toContain(KEY);
    }
    expect(r.err).toContain("https://github.com/o/r/pull/1");
    expect(remoteRefs(remote)).toBe(before);
  });

  it("creates nothing unless confirmed, even with --yes", async () => {
    const { dir } = withRemote();
    const { calls, gh } = fakeGh();
    const r = await prRun(dir, new FakeClient(ANSWER), { create: true, yes: true }, { gh, asker: new FakeAsker({}), isTTY: true });
    expect(r.code).toBe(0);
    expect(calls.map((c) => c.args[1])).toEqual(["list"]);
    expect(r.err).toContain("No pull request was created");
  });

  async function refused(dir: string, message: string, options = {}, deps = {}) {
    const client = new FakeClient(ANSWER);
    const { calls, gh } = fakeGh(options);
    const r = await prRun(dir, client, { create: true, yes: true }, { gh, asker: yes(), isTTY: true, ...deps });
    expect(r.code).not.toBe(0);
    expect(r.err).toContain(message);
    // refused before anything is sent or created
    expect(client.settings).toEqual([]);
    expect(calls.filter((c) => c.args[1] === "create")).toEqual([]);
  }

  it("needs a terminal", async () => {
    await refused(withRemote().dir, "needs a terminal", {}, { isTTY: false });
  });

  it("fails clearly when the branch is not on the remote, and does not push it", async () => {
    const { dir, remote } = withRemote(false);
    const before = remoteRefs(remote);
    await refused(dir, 'the branch "feature/hello" is not on "origin"');
    expect(remoteRefs(remote)).toBe(before);
  });

  it("does not take a branch with a longer name for this one", async () => {
    const { dir } = withRemote(false);
    git(dir, ["push", "-q", "origin", "feature/hello:refs/heads/other/refs/heads/feature/hello"]);
    await refused(dir, "is not on");
  });

  it("fails when there are commits that were not pushed", async () => {
    const { dir } = withRemote();
    commitAll(dir, "fix: later");
    await refused(dir, "not at your current commit");
  });

  it("fails without a remote", async () => {
    await refused(branchRepo(), 'a remote called "origin"');
  });

  it("fails with a pull request already open", async () => {
    await refused(withRemote().dir, "already an open pull request", { list: '[{"url":"u"}]' });
  });

  it("fails on the base branch", async () => {
    const { dir } = withRemote();
    git(dir, ["switch", "-q", "main"]);
    commitAll(dir, "chore: on main");
    await refused(dir, 'you are on the base branch "main"');
  });

  it("reports a gh failure", async () => {
    const { dir } = withRemote();
    const { gh } = fakeGh({ failCreate: true });
    const r = await prRun(dir, new FakeClient(ANSWER), { create: true, yes: true }, { gh, asker: yes(), isTTY: true });
    expect(r).toMatchObject({ code: 1, err: expect.stringContaining("gh could not create") });
  });

  it("creates nothing if HEAD moved while it was asking", async () => {
    const { dir } = withRemote();
    const { calls, gh } = fakeGh();
    const asker = new FakeAsker({
      confirm: () => {
        write(dir, "x", "x");
        commitAll(dir, "fix: meanwhile");
        return true;
      },
    });
    const r = await prRun(dir, new FakeClient(ANSWER), { create: true, yes: true }, { gh, asker, isTTY: true });
    expect(r.code).toBe(1);
    expect(calls.map((c) => c.args[1])).toEqual(["list"]);
  });
});

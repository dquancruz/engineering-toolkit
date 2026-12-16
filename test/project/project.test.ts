import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runProjectDone, runProjectList, runProjectLog, runProjectLogin, runProjectLogout, runProjectStatus, type ProjectDeps } from "../../src/commands/project.js";
import { NegativeError, UsageError } from "../../src/errors.js";
import { credentialsFile, loadCredentials, normalizeUrl } from "../../src/project-tracker/credentials.js";
import { githubSlug, resolveProject } from "../../src/project-tracker/resolve.js";
import { git, newRepo } from "../git-helpers.js";
import { tmpDir } from "../helpers.js";

const URL_ = "https://pt.example.com";
const TOKEN = "pt_abcdefghijklmnopqrstuvwxyz012345";

interface Call {
  method: string;
  path: string;
  auth: string | null;
  body: unknown;
}

const projects = [
  {
    id: "11111111-1111-4111-8111-111111111111",
    slug: "project-tracker",
    name: "Project Tracker",
    status: "en_progreso",
    summary: "Track my projects",
    updatedAt: "2026-12-15T10:00:00Z",
    links: [{ kind: "repo", url: "https://github.com/dquancruz/project-tracker" }],
  },
  {
    id: "22222222-2222-4222-8222-222222222222",
    slug: "finance-tracker",
    name: "Finance Tracker",
    status: "pausado",
    summary: null,
    updatedAt: "2026-11-01T10:00:00Z",
    links: [],
  },
];

const detail = {
  ...projects[0],
  milestones: [
    { id: "m1", title: "Deploy to Railway", dueDate: "2026-12-10", doneAt: null },
    { id: "m2", title: "Mobile app", dueDate: null, doneAt: "2026-12-14T00:00:00Z" },
    { id: "m3", title: "Use it daily", dueDate: null, doneAt: null },
  ],
  logs: [{ kind: "bloqueo", bodyMd: "Railway pulls Expo\nmore", createdAt: "2026-12-14T00:00:00Z", source: "web" }],
  githubRepos: [],
};

/** A fake API: records the calls and answers like Project Tracker does. */
function fakeApi(overrides: { meStatus?: number } = {}) {
  const calls: Call[] = [];
  const fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    calls.push({
      method: init?.method ?? "GET",
      path: url.pathname + url.search,
      auth: headers.get("authorization"),
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    });
    if (headers.get("authorization") !== `Bearer ${TOKEN}`) return Response.json({ error: "Token inválido" }, { status: 401 });
    const p = url.pathname.replace("/api/v1", "");
    if (p === "/me") {
      if (overrides.meStatus) return Response.json({ error: "x" }, { status: overrides.meStatus });
      return Response.json({ name: "Daniel", email: "d@example.com" });
    }
    if (p === "/projects") return Response.json(projects);
    if (p === "/metrics") return Response.json({ wip: { count: 5, limit: 3, over: true }, stale: [{ name: "Finance Tracker", daysSinceActivity: 44.2 }], staleDays: 14 });
    if (p === `/projects/${projects[0]!.id}`) return Response.json(detail);
    if (p === `/projects/${projects[0]!.id}/metrics`) {
      return Response.json({ daysSinceActivity: 0.2, stale: false, milestones: { total: 3, done: 1, overdue: 1 }, logs: { total: 4, perWeek: [{ count: 1 }, { count: 2 }] } });
    }
    if (/^\/projects\/[^/]+\/logs$/.test(p) && init?.method === "POST") return Response.json({ id: "l1", createdAt: "x" }, { status: 201 });
    if (p.startsWith(`/projects/${projects[0]!.id}/milestones/`) && init?.method === "PATCH") return Response.json({ id: "m1", title: "Deploy to Railway" });
    return Response.json({ error: "Proyecto no encontrado" }, { status: 404 });
  });
  return { calls, fetch: fetch as unknown as typeof globalThis.fetch };
}

function output() {
  const out: string[] = [];
  const err: string[] = [];
  vi.spyOn(console, "log").mockImplementation((...a) => void out.push(a.join(" ")));
  vi.spyOn(console, "error").mockImplementation((...a) => void err.push(a.join(" ")));
  return { out, err, text: () => out.join("\n") };
}

/** A logged-in setup in a temporary home, inside a repo whose origin is the project's GitHub repo. */
function loggedIn(api = fakeApi()): { deps: ProjectDeps; api: ReturnType<typeof fakeApi>; repo: string } {
  const home = tmpDir();
  const repo = newRepo();
  git(repo, ["remote", "add", "origin", "git@github.com:dquancruz/project-tracker.git"]);
  const configDir = path.join(home, ".config", "engkit");
  fs.mkdirSync(configDir, { recursive: true });
  fs.writeFileSync(path.join(configDir, "project-tracker.json"), JSON.stringify({ url: URL_, token: TOKEN }));
  return { deps: { home, env: {}, cwd: repo, fetch: api.fetch, now: () => new Date("2026-12-15T12:00:00Z") }, api, repo };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("credentials", () => {
  it("accepts https and http only on localhost", () => {
    expect(normalizeUrl("https://pt.example.com/")).toBe("https://pt.example.com");
    expect(normalizeUrl("http://localhost:8787")).toBe("http://localhost:8787");
    expect(() => normalizeUrl("http://pt.example.com")).toThrow(UsageError);
    expect(() => normalizeUrl("nope")).toThrow(UsageError);
  });

  it("the environment wins over the file", () => {
    const { deps } = loggedIn();
    expect(loadCredentials(deps)?.source).toBe("file");
    const env = { PROJECT_TRACKER_URL: "https://other.example.com", PROJECT_TRACKER_TOKEN: "pt_from_env_xxxxxxxxxxxxxxxxxxx" };
    expect(loadCredentials({ ...deps, env })).toEqual({ url: "https://other.example.com", token: env.PROJECT_TRACKER_TOKEN, source: "env" });
  });

  it("XDG_CONFIG_HOME moves the file", () => {
    expect(credentialsFile({ env: { XDG_CONFIG_HOME: "/x" }, home: "/h" })).toBe(path.join("/x", "engkit", "project-tracker.json"));
  });
});

describe("engkit project login / logout", () => {
  it("checks the token against the API and saves it readable by the owner only", async () => {
    const api = fakeApi();
    const home = tmpDir();
    const o = output();
    const code = await runProjectLogin({ url: `${URL_}/` }, { home, env: {}, fetch: api.fetch, readToken: async () => ` ${TOKEN}\n` });
    expect(code).toBe(0);
    expect(o.text()).toContain("as Daniel <d@example.com>");
    const file = credentialsFile({ home, env: {} });
    expect(JSON.parse(fs.readFileSync(file, "utf-8"))).toEqual({ url: URL_, token: TOKEN });
    if (process.platform !== "win32") expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    expect(api.calls[0]).toMatchObject({ method: "GET", path: "/api/v1/me", auth: `Bearer ${TOKEN}` });

    output();
    expect(runProjectLogout({ home, env: {} })).toBe(0);
    expect(fs.existsSync(file)).toBe(false);
  });

  it("refuses something that is not a token and saves nothing", async () => {
    const home = tmpDir();
    await expect(runProjectLogin({ url: URL_ }, { home, env: {}, fetch: fakeApi().fetch, readToken: async () => "hello" })).rejects.toThrow(UsageError);
    expect(fs.existsSync(credentialsFile({ home, env: {} }))).toBe(false);
  });

  it("a rejected token is not saved", async () => {
    const home = tmpDir();
    await expect(
      runProjectLogin({ url: URL_ }, { home, env: {}, fetch: fakeApi().fetch, readToken: async () => "pt_wrongwrongwrongwrongwrong" })
    ).rejects.toThrow(/rejected/);
    expect(fs.existsSync(credentialsFile({ home, env: {} }))).toBe(false);
  });

  it("an unreachable API is a usage error", async () => {
    const home = tmpDir();
    const down = (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    await expect(runProjectLogin({ url: URL_ }, { home, env: {}, fetch: down, readToken: async () => TOKEN })).rejects.toThrow(/could not be reached/);
  });

  it("without login the commands say how to log in", async () => {
    await expect(runProjectList({}, { home: tmpDir(), env: {}, fetch: fakeApi().fetch })).rejects.toThrow(/engkit project login/);
  });
});

describe("engkit project list", () => {
  it("lists by status and warns over the limit and about stale projects", async () => {
    const { deps } = loggedIn();
    const o = output();
    expect(await runProjectList({}, deps)).toBe(0);
    const text = o.text();
    expect(text.indexOf("project-tracker")).toBeLessThan(text.indexOf("finance-tracker"));
    expect(text).toMatch(/project-tracker\s+in progress\s+Project Tracker\s+\(today\)/);
    expect(text).toContain("In progress: 5/3 — 2 over the limit");
    expect(text).toContain("Finance Tracker (44 d)");
  });

  it("--status and --json", async () => {
    const { deps, api } = loggedIn();
    const o = output();
    await runProjectList({ status: "in-progress", json: true }, deps);
    expect(api.calls[0]!.path).toBe("/api/v1/projects?status=en_progreso");
    expect(JSON.parse(o.text()).wip.over).toBe(true);
    await expect(runProjectList({ status: "nope" }, deps)).rejects.toThrow(UsageError);
  });
});

describe("engkit project log", () => {
  it("finds the project from the git remote and posts as cli", async () => {
    const { deps, api } = loggedIn();
    const o = output();
    expect(await runProjectLog(["Deployed", "the", "API"], { kind: "blocker" }, deps)).toBe(0);
    const post = api.calls.find((c) => c.method === "POST")!;
    expect(post.path).toBe(`/api/v1/projects/${projects[0]!.id}/logs`);
    expect(post.body).toEqual({ kind: "bloqueo", bodyMd: "Deployed the API", source: "cli" });
    expect(o.text()).toContain("Logged to Project Tracker (blocker)");
  });

  it("--project by slug or part of the name", async () => {
    const { deps, api } = loggedIn();
    const o = output();
    expect(await runProjectLog(["x"], { project: "finance" }, deps)).toBe(0);
    expect(api.calls.find((c) => c.method === "POST")!.path).toBe(`/api/v1/projects/${projects[1]!.id}/logs`);
    expect(o.text()).toContain("Logged to Finance Tracker (progress)");
    await expect(runProjectLog(["x"], { project: "tracker" }, deps)).rejects.toThrow(/matches 2 projects/);
    await expect(runProjectLog(["x"], { project: "nothing" }, deps)).rejects.toThrow(/No project "nothing"/);
  });

  it("outside a repository it asks for --project", async () => {
    const { deps } = loggedIn();
    await expect(runProjectLog(["x"], {}, { ...deps, cwd: tmpDir() })).rejects.toThrow(/--project/);
  });

  it("an empty message or a bad kind is a usage error", async () => {
    const { deps } = loggedIn();
    await expect(runProjectLog([" "], {}, deps)).rejects.toThrow(UsageError);
    await expect(runProjectLog(["x"], { kind: "rant" }, deps)).rejects.toThrow(/--kind/);
  });
});

describe("engkit project status and done", () => {
  it("shows milestones, overdue ones and the latest entries", async () => {
    const { deps } = loggedIn();
    const o = output();
    expect(await runProjectStatus({}, deps)).toBe(0);
    const text = o.text();
    expect(text).toContain("Project Tracker  [in progress]");
    expect(text).toContain("Milestones: 1/3, 1 overdue");
    expect(text).toContain("[ ] Deploy to Railway  (overdue 2026-12-10)");
    expect(text).toContain("[x] Mobile app");
    expect(text).toMatch(/2026-12-14\s+blocker\s+Railway pulls Expo$/m);
  });

  it("ticks a milestone by part of its title", async () => {
    const { deps, api } = loggedIn();
    const o = output();
    expect(await runProjectDone(["deploy"], {}, deps)).toBe(0);
    const patch = api.calls.find((c) => c.method === "PATCH")!;
    expect(patch.path).toBe(`/api/v1/projects/${projects[0]!.id}/milestones/m1`);
    expect(patch.body).toEqual({ done: true });
    expect(o.text()).toContain("Done: Deploy to Railway  (2/3 in Project Tracker)");
  });

  it("no match or several matches is a negative result", async () => {
    const { deps } = loggedIn();
    await expect(runProjectDone(["nothing"], {}, deps)).rejects.toThrow(NegativeError);
    // "mobile app" is done: only --reopen finds it
    await expect(runProjectDone(["mobile"], {}, deps)).rejects.toThrow(/No open milestone/);
    output();
    expect(await runProjectDone(["mobile"], { reopen: true }, deps)).toBe(0);
  });
});

describe("resolve", () => {
  it("reads GitHub URLs in every form", () => {
    for (const url of [
      "https://github.com/DQuanCruz/Project-Tracker.git",
      "git@github.com:dquancruz/project-tracker.git",
      "ssh://git@github.com/dquancruz/project-tracker",
      "https://token@github.com/dquancruz/project-tracker/",
    ]) {
      expect(githubSlug(url)).toBe("dquancruz/project-tracker");
    }
    expect(githubSlug("https://gitlab.com/a/b")).toBeNull();
  });

  it("two projects with the same repo link are ambiguous", () => {
    const repo = newRepo();
    git(repo, ["remote", "add", "origin", "https://github.com/dquancruz/project-tracker"]);
    const twin = { ...projects[0]!, id: "x", slug: "twin" };
    expect(() => resolveProject([projects[0]!, twin] as never, undefined, repo)).toThrow(/More than one project/);
  });
});

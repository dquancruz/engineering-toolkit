import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { runCheck } from "../src/commands/check.js";
import { runInit, runInitProfiles } from "../src/commands/init.js";
import { runLayoutMigrate } from "../src/commands/layout.js";
import { runLog, runNewLogEntry } from "../src/commands/log.js";
import { runNewPending } from "../src/commands/new.js";
import { runPendingList } from "../src/commands/pending.js";
import { loadConfig } from "../src/config.js";
import { parseFrontmatter } from "../src/docs/frontmatter.js";
import { UsageError } from "../src/errors.js";
import { parseCodeowners } from "../src/team/install.js";
import { TODAY, commit, edit, git, read, write } from "./check/helpers.js";
import { captureConsole, tmpDir } from "./helpers.js";

vi.setConfig({ testTimeout: 60_000 });

const quiet = <T>(fn: () => T): T => captureConsole(fn).result;
const exists = (dir: string, file: string) => fs.existsSync(path.join(dir, file));
const opts = (dir: string, extra: object = {}) => ({ cwd: dir, owner: "Jane Doe", today: TODAY, ...extra });
const errors = (dir: string) => runCheck("es", { cwd: dir, today: TODAY }).errors.map((f) => `${f.file}:${f.line ?? "-"} [${f.rule}]`);

function gitDir(): string {
  const dir = tmpDir();
  git(dir, "init", "-q", "-b", "main");
  return dir;
}

async function team(dir: string, lang: "es" | "en" = "es", extra: object = {}) {
  const { result } = captureConsole(() => runInitProfiles(lang, { ...opts(dir), profiles: ["team"], interactive: false, ...extra }));
  return result;
}

describe("team profile", () => {
  it("in a new project: base documents in the folder layout, team files and the task skills; check passes", async () => {
    const dir = gitDir();
    expect(await team(dir)).toBe(0);
    expect(loadConfig(dir).layout).toEqual({ pending: "dir", log: "dir" });
    for (const file of [
      "CONTRIBUTING.md",
      ".github/pull_request_template.md",
      ".github/CODEOWNERS",
      ".github/workflows/engkit-check.yml",
      ".agents/skills/task-plan/SKILL.md",
      ".agents/skills/task-done/SKILL.md",
      ".claude/skills/task-plan/SKILL.md",
      ".claude/skills/task-done/SKILL.md",
      "docs/pendientes/.gitkeep",
    ]) {
      expect(exists(dir, file), file).toBe(true);
    }
    expect(read(dir, "CONTRIBUTING.md")).toContain("[Pendientes](docs/pendientes)");
    expect(read(dir, "CONTRIBUTING.md")).toContain("[CLAUDE.md](CLAUDE.md)");
    expect(read(dir, ".github/CODEOWNERS")).toMatch(/^# \/docs\/adr\/ @TODO$/m);
    expect(read(dir, ".github/workflows/engkit-check.yml")).toMatch(/releases\/download\/v\d+\.\d+\.\d+\/engineering-toolkit-\d+\.\d+\.\d+\.tgz/);
    expect(read(dir, ".gitignore").split("\n")).toEqual(expect.arrayContaining(["CLAUDE.local.md", ".claude/settings.local.json", ".engkit.local.json"]));
    commit(dir, "team");
    const result = runCheck("es", { cwd: dir, today: TODAY });
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
  });

  it("with targets the rules are in AGENTS.md and CONTRIBUTING.md links it (en)", async () => {
    const dir = gitDir();
    expect(await team(dir, "en", { targets: ["claude", "codex"], codeowners: ["@acme/leads", "ana@example.com"] })).toBe(0);
    expect(read(dir, "CONTRIBUTING.md")).toContain("[AGENTS.md](AGENTS.md)");
    expect(read(dir, ".github/CODEOWNERS")).toMatch(/^\/AGENTS\.md @acme\/leads ana@example\.com$/m);
    expect(read(dir, ".agents/skills/task-done/SKILL.md")).toContain("name: task-done");
  });

  it("in an existing project: keeps its documents and files, adds only missing .gitignore lines, and runs again unchanged", async () => {
    const dir = gitDir();
    quiet(() => runInit("es", opts(dir)));
    write(dir, ".gitignore", "node_modules/\n.engkit.local.json\n");
    write(dir, "CONTRIBUTING.md", "# Ours\n");
    const { stdout } = captureConsole(() => runInitProfiles("es", { ...opts(dir), profiles: ["team"], interactive: false }));
    expect(stdout).toContain("engkit layout migrate");
    expect(loadConfig(dir).layout).toBeUndefined();
    expect(read(dir, "CONTRIBUTING.md")).toBe("# Ours\n");
    expect(read(dir, ".gitignore")).toBe("node_modules/\n.engkit.local.json\n\n# Configuración personal (engkit, perfil team)\nCLAUDE.local.md\n.claude/settings.local.json\n");
    const snapshot = () => ["CONTRIBUTING.md", ".gitignore", ".github/CODEOWNERS", ".claude/skills/task-plan/SKILL.md"].map((f) => read(dir, f));
    const before = snapshot();
    await team(dir);
    expect(snapshot()).toEqual(before);
  });

  it("--codeowners is checked and only goes with the team profile", async () => {
    expect(parseCodeowners("@ana, @org/team-x ,bo@example.com")).toEqual(["@ana", "@org/team-x", "bo@example.com"]);
    for (const bad of ["ana", "@", "@org/", "", "@a b"]) expect(() => parseCodeowners(bad), bad).toThrow(UsageError);
    const dir = tmpDir();
    await expect(runInitProfiles("es", { ...opts(dir), profiles: ["base"], codeowners: ["@ana"] })).rejects.toThrow(UsageError);
  });
});

/** A git project with the single-file layout, two open pending items, a closed one and two log entries. */
function singleFileProject(): string {
  const dir = gitDir();
  quiet(() => runInit("es", opts(dir)));
  quiet(() => runNewPending("Retención de datos", "es", opts(dir)));
  quiet(() => runNewPending("Límite de API", "es", opts(dir, { type: "review" })));
  quiet(() => runNewPending("Viejo", "es", opts(dir)));
  edit(dir, "docs/pendientes.md", /(### P-03[\s\S]*?)status: open/, "$1status: closed");
  edit(dir, "docs/pendientes.md", "### P-01: Retención de datos\n", "### P-01: Retención de datos\n\nVer `docs/x`.\n");
  fs.appendFileSync(path.join(dir, "BITACORA.md"), "\n## 2026-03-01\n\n### Verificado\n- el límite es 100\n\n### No verificado\n- subirá en abril\n");
  quiet(() => runNewLogEntry("Reunión", "es", opts(dir)));
  edit(dir, "docs/diseno-vigente.md", "## Alcance", "## Alcance\n\nVer P-01, P-02 y P-03.");
  commit(dir, "single files");
  return dir;
}

describe("engkit layout migrate", () => {
  it("--dry-run writes nothing", () => {
    const dir = singleFileProject();
    const { stdout } = captureConsole(() => runLayoutMigrate({ cwd: dir, dryRun: true, today: TODAY }));
    expect(stdout).toContain("would create  docs/pendientes/01-retencion-de-datos.md");
    expect(stdout).toContain("would drop  P-03");
    expect(git(dir, "status", "--porcelain")).toBe("");
  });

  it("moves open items with their numbers and every log entry, keeps references valid and check passes", () => {
    const dir = singleFileProject();
    expect(quiet(() => runLayoutMigrate({ cwd: dir, today: TODAY }))).toBe(0);
    expect(exists(dir, "docs/pendientes.md")).toBe(false);
    expect(exists(dir, "BITACORA.md")).toBe(false);
    expect(fs.readdirSync(path.join(dir, "docs/pendientes")).sort()).toEqual(["01-retencion-de-datos.md", "02-limite-de-api.md"]);
    const first = read(dir, "docs/pendientes/01-retencion-de-datos.md");
    expect(parseFrontmatter(first)?.data).toEqual({ id: "P-01", type: "question", owner: "Jane Doe", date: TODAY });
    expect(first).toContain("# P-01: Retención de datos\n\nVer `docs/x`.\n\nTODO: describe el pendiente");
    expect(first).not.toContain("- status:");
    expect(parseFrontmatter(read(dir, "docs/pendientes/02-limite-de-api.md"))?.data["type"]).toBe("review");

    expect(fs.readdirSync(path.join(dir, "docs/bitacora")).sort()).toEqual(["2026-03-01-entrada.md", "2026-03-09-reunion.md"]);
    expect(read(dir, "docs/bitacora/2026-03-01-entrada.md")).toBe(
      "---\ndate: 2026-03-01\nowner: Jane Doe\n---\n\n# Entrada del 2026-03-01\n\n## Verificado\n- el límite es 100\n\n## No verificado\n- subirá en abril\n"
    );
    expect(read(dir, "CLAUDE.md")).toContain("[Bitácora](docs/bitacora)");
    expect(read(dir, "CLAUDE.md")).toContain("[Pendientes](docs/pendientes)");
    expect(loadConfig(dir)).toMatchObject({
      paths: { pending: "docs/pendientes", log: "docs/bitacora" },
      layout: { pending: "dir", log: "dir", previous: { pending: "docs/pendientes.md", log: "BITACORA.md" } },
    });

    commit(dir, "migrate");
    // P-03 was closed and dropped: its ID is still in the history of the old file
    expect(errors(dir)).toEqual([]);
    expect(quiet(() => runPendingList({ cwd: dir })).map((i) => i.id)).toEqual(["P-01", "P-02"]);
    expect(quiet(() => runLog({ cwd: dir, all: true })).map((e) => e.verified)).toEqual([["el límite es 100"], []]);
    expect(quiet(() => runNewPending("Costos", "es", opts(dir)))).toBe("P-costos");

    expect(quiet(() => runLayoutMigrate({ cwd: dir }))).toBe(0);
  });

  it("refuses a project that is not initialized or a folder in the way", () => {
    expect(() => quiet(() => runLayoutMigrate({ cwd: tmpDir() }))).toThrow(UsageError);
    const dir = singleFileProject();
    fs.mkdirSync(path.join(dir, "docs/pendientes"), { recursive: true });
    write(dir, "docs/pendientes/x.md", "x");
    expect(() => quiet(() => runLayoutMigrate({ cwd: dir }))).toThrow(UsageError);
    expect(exists(dir, "docs/pendientes.md")).toBe(true);
  });

  it("a migrated item keeps its number; any other id must match the file name", () => {
    const dir = singleFileProject();
    quiet(() => runLayoutMigrate({ cwd: dir, today: TODAY }));
    commit(dir, "migrate");
    edit(dir, "docs/pendientes/02-limite-de-api.md", "id: P-02", "id: P-05");
    expect(errors(dir)).toContain("docs/pendientes/02-limite-de-api.md:2 [unique-id]");
  });
});

describe("exit codes of phase 15", () => {
  const bin = path.join(import.meta.dirname, "..", "dist", "cli.js");
  const run = (dir: string, args: string[]) => spawnSync(process.execPath, [bin, ...args], { cwd: dir, encoding: "utf-8" }).status;

  it("layout migrate 2 without a project, 0 with one; init 2 for a bad --codeowners or one without the team profile", () => {
    const empty = tmpDir();
    expect(run(empty, ["layout", "migrate"])).toBe(2);
    expect(run(empty, ["init", "--profile", "team", "--codeowners", "nobody"])).toBe(2);
    expect(run(empty, ["init", "--codeowners", "@ana"])).toBe(2);
    expect(run(empty, ["init", "--profile", "team", "--codeowners", "@ana"])).toBe(0);
    expect(run(empty, ["layout", "migrate"])).toBe(0);
    expect(run(singleFileProject(), ["layout", "migrate", "--dry-run"])).toBe(0);
  });
});

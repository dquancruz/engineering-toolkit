import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { runCheck } from "../src/commands/check.js";
import { runInit } from "../src/commands/init.js";
import { parseSince, runLog, runNewLogEntry } from "../src/commands/log.js";
import { runNewPending } from "../src/commands/new.js";
import { runPendingClose, runPendingList } from "../src/commands/pending.js";
import { runNewSpec, runSpecClose, runSpecList, uncheckedBoxes } from "../src/commands/spec.js";
import { loadConfig } from "../src/config.js";
import { parseFrontmatter } from "../src/docs/frontmatter.js";
import { parseLogFile } from "../src/docs/log-store.js";
import { loadProjectInfo } from "../src/prompt/project.js";
import { NegativeError, UsageError } from "../src/errors.js";
import { TODAY, commit, edit, git, read, write } from "./check/helpers.js";
import { captureConsole, tmpDir } from "./helpers.js";

vi.setConfig({ testTimeout: 30_000 });

const quiet = <T>(fn: () => T): T => captureConsole(fn).result;
const opts = (dir: string, extra: object = {}) => ({ cwd: dir, owner: "Jane Doe", today: TODAY, ...extra });

/** A git repository initialized by engkit (es), with the given layout, committed. */
function repo(layout?: "file" | "dir"): string {
  const dir = tmpDir();
  git(dir, "init", "-q", "-b", "main");
  quiet(() => runInit("es", { ...opts(dir), ...(layout ? { layout } : {}) }));
  commit(dir, "init");
  return dir;
}

const errors = (dir: string, today = TODAY) => runCheck("es", { cwd: dir, today }).errors.map((f) => `${f.file}:${f.line ?? "-"} [${f.rule}]`);
const warnings = (dir: string, today = TODAY) => runCheck("es", { cwd: dir, today }).warnings.map((f) => `${f.file}:${f.line ?? "-"} [${f.rule}]`);

describe(".engkit.json: layout and specs", () => {
  it("accepts valid values and rejects unknown keys and values", () => {
    const dir = tmpDir();
    write(dir, ".engkit.json", JSON.stringify({ layout: { pending: "dir" }, specs: { dir: "specs", staleDays: 10 } }));
    expect(loadConfig(dir)).toMatchObject({ layout: { pending: "dir" }, specs: { dir: "specs", staleDays: 10 } });
    for (const bad of [{ layout: { pending: "folder" } }, { layout: { adr: "dir" } }, { specs: { staleDays: 0 } }, { specs: { dir: "../x" } }, { specs: { other: 1 } }]) {
      write(dir, ".engkit.json", JSON.stringify(bad));
      expect(() => loadConfig(dir), JSON.stringify(bad)).toThrow(UsageError);
    }
  });
});

describe("specs", () => {
  it("creates a spec without engkit init, lists it and refuses to close it while a box is unticked", () => {
    const dir = tmpDir();
    const file = quiet(() => runNewSpec("Pagos con tarjeta", "es", opts(dir, { ticket: "PAY-1" })));
    expect(file).toBe("docs/specs/pagos-con-tarjeta.md");
    const text = read(dir, file);
    expect(parseFrontmatter(text)?.data).toEqual({ id: "SPEC-pagos-con-tarjeta", owner: "Jane Doe", date: TODAY, ticket: "PAY-1" });
    expect(text).toContain("# Pagos con tarjeta");
    expect(() => quiet(() => runNewSpec("Pagos con tarjeta", "es", opts(dir)))).toThrow(UsageError);

    const [spec] = quiet(() => runSpecList({ cwd: dir, today: "2026-03-19" }));
    expect(spec).toMatchObject({ slug: "pagos-con-tarjeta", ageDays: 10, ticket: "PAY-1" });
    expect(spec!.open.length).toBe(5);

    expect(() => quiet(() => runSpecClose("pagos-con-tarjeta", { cwd: dir }))).toThrow(NegativeError);
    expect(fs.existsSync(path.join(dir, file))).toBe(true);

    write(dir, file, read(dir, file).replace(/- \[ \]/g, "- [x]"));
    quiet(() => runSpecClose("SPEC-pagos-con-tarjeta", { cwd: dir }));
    expect(fs.existsSync(path.join(dir, file))).toBe(false);
  });

  it("closes with --force, finds a spec by path and fails for an unknown one", () => {
    const dir = tmpDir();
    quiet(() => runNewSpec("Search", "en", opts(dir)));
    expect(read(dir, "docs/specs/search.md")).toMatch(/^ticket:$/m);
    const { stdout } = captureConsole(() => runSpecClose("docs/specs/search.md", { cwd: dir, force: true }));
    expect(stdout).toContain("--force");
    expect(() => quiet(() => runSpecClose("nope", { cwd: dir }))).toThrow(UsageError);
  });

  it("ignores boxes in comments and code, and uses specs.dir", () => {
    expect(uncheckedBoxes("- [ ] a\n- [x] b\n<!-- - [ ] c -->\n```\n- [ ] d\n```\n  * [ ] e\n").map((b) => b.text)).toEqual(["a", "e"]);
    const dir = tmpDir();
    write(dir, ".engkit.json", JSON.stringify({ specs: { dir: "work" } }));
    expect(quiet(() => runNewSpec("X", "en", opts(dir)))).toBe("work/x.md");
  });

  it("check warns about a spec older than specs.staleDays or without a date", () => {
    const dir = repo();
    quiet(() => runNewSpec("Vieja", "es", opts(dir)));
    expect(warnings(dir, "2026-04-08")).toEqual([]);
    expect(warnings(dir, "2026-04-09")).toEqual(["docs/specs/vieja.md:4 [spec-stale]"]);
    edit(dir, "docs/specs/vieja.md", /^date: .*$/m, "date: luego");
    expect(warnings(dir)).toEqual(["docs/specs/vieja.md:4 [spec-stale]"]);
  });

  it("check reports broken references in a spec", () => {
    const dir = repo();
    quiet(() => runNewSpec("Refs", "es", opts(dir)));
    fs.appendFileSync(path.join(dir, "docs/specs/refs.md"), "\nVer ADR-0009.\n");
    expect(errors(dir)).toEqual([expect.stringMatching(/^docs\/specs\/refs\.md:\d+ \[broken-ref\]$/)]);
  });
});

describe("pending items in a single file", () => {
  it("close deletes the entry, keeps the rest and never gives its number again", () => {
    const dir = repo();
    quiet(() => runNewPending("Uno", "es", opts(dir)));
    quiet(() => runNewPending("Dos", "es", opts(dir)));
    quiet(() => runNewPending("Tres", "es", opts(dir)));
    quiet(() => runPendingClose("3", opts(dir)));
    let text = read(dir, "docs/pendientes.md");
    expect(text).not.toContain("### P-03");
    expect(text).toContain("### P-01: Uno");
    expect(text).toMatch(/- date: 2026-03-09\n\nTODO: describe el pendiente y enlaza a la fuente\.\n\n### P-02: Dos/);
    expect(parseFrontmatter(text)?.data["last_id"]).toBe("P-03");
    expect(quiet(() => runNewPending("Cuatro", "es", opts(dir)))).toBe("P-04");

    quiet(() => runPendingClose("P-02", opts(dir)));
    text = read(dir, "docs/pendientes.md");
    expect(text).toContain("### P-01: Uno");
    expect(text).toContain("### P-04: Cuatro");
    expect(text).not.toContain("Dos");
    expect(text.endsWith("\n")).toBe(true);
    expect(errors(dir)).toEqual([]);
  });

  it("references to a closed item stay valid when git history has it, and are errors when no history has it", () => {
    const dir = repo();
    quiet(() => runNewPending("Retención", "es", opts(dir)));
    commit(dir, "pending");
    const { stdout } = captureConsole(() => {
      edit(dir, "docs/diseno-vigente.md", "## Alcance", "## Alcance\n\nResuelve P-01.");
      runPendingClose("P-01", opts(dir));
    });
    expect(stdout).toContain("docs/diseno-vigente.md");
    expect(errors(dir)).toEqual([]);
    edit(dir, "docs/diseno-vigente.md", "P-01.", "P-01 y P-05.");
    expect(errors(dir)).toEqual([expect.stringMatching(/^docs\/diseno-vigente\.md:\d+ \[broken-ref\]$/)]);

    // without git nothing says that P-01 existed
    fs.rmSync(path.join(dir, ".git"), { recursive: true, force: true });
    expect(errors(dir).filter((e) => e.endsWith("[broken-ref]")).length).toBe(2);
  });

  it("list shows the open ones (--all adds closed entries); close fails for an unknown ID", () => {
    const dir = repo();
    quiet(() => runNewPending("Abierto", "es", opts(dir)));
    quiet(() => runNewPending("Cerrado", "es", opts(dir)));
    edit(dir, "docs/pendientes.md", /(### P-02[\s\S]*?)status: open/, "$1status: closed");
    expect(quiet(() => runPendingList({ cwd: dir })).map((i) => i.id)).toEqual(["P-01"]);
    expect(quiet(() => runPendingList({ cwd: dir, all: true })).map((i) => `${i.id} ${i.status}`)).toEqual(["P-01 open", "P-02 closed"]);
    const { stdout } = captureConsole(() => runPendingList({ cwd: dir, json: true }));
    expect(JSON.parse(stdout)).toEqual([expect.objectContaining({ id: "P-01", title: "Abierto", owner: "Jane Doe", file: "docs/pendientes.md" })]);
    expect(() => quiet(() => runPendingClose("P-09", opts(dir)))).toThrow(UsageError);
  });
});

describe("folder layout", () => {
  it("init --layout dir creates the folders and stores the layout", () => {
    const dir = repo("dir");
    expect(loadConfig(dir)).toMatchObject({
      layout: { pending: "dir", log: "dir" },
      paths: { pending: "docs/pendientes", log: "docs/bitacora" },
    });
    expect(fs.existsSync(path.join(dir, "docs/pendientes/.gitkeep"))).toBe(true);
    expect(fs.existsSync(path.join(dir, "docs/bitacora/.gitkeep"))).toBe(true);
    expect(fs.existsSync(path.join(dir, "BITACORA.md"))).toBe(false);
    expect(errors(dir)).toEqual([]);
    expect(warnings(dir)).toEqual([]);
  });

  it("init --layout dir refuses a project whose log or pending items are a single file", () => {
    const dir = repo();
    expect(() => quiet(() => runInit("es", { ...opts(dir), layout: "dir" }))).toThrow(UsageError);
  });

  it("a pending item is a file named after its title; check validates it", () => {
    const dir = repo("dir");
    expect(quiet(() => runNewPending("Límite de API", "es", opts(dir)))).toBe("P-limite-de-api");
    expect(parseFrontmatter(read(dir, "docs/pendientes/limite-de-api.md"))?.data).toEqual({
      id: "P-limite-de-api", type: "question", owner: "Jane Doe", date: TODAY,
    });
    expect(() => quiet(() => runNewPending("Límite de API", "es", opts(dir)))).toThrow(UsageError);
    expect(() => quiet(() => runNewPending(undefined, "es", opts(dir)))).toThrow(UsageError);
    expect(errors(dir)).toEqual([]);

    edit(dir, "docs/pendientes/limite-de-api.md", "id: P-limite-de-api", "id: P-otro");
    edit(dir, "docs/pendientes/limite-de-api.md", "owner: Jane Doe", "owner: TODO");
    edit(dir, "docs/pendientes/limite-de-api.md", "type: question", "type: idea");
    expect(errors(dir)).toEqual([
      "docs/pendientes/limite-de-api.md:2 [unique-id]",
      "docs/pendientes/limite-de-api.md:3 [pending-entry]",
      "docs/pendientes/limite-de-api.md:4 [pending-owner]",
      // its heading still names the old ID
      "docs/pendientes/limite-de-api.md:8 [broken-ref]",
    ]);
  });

  it("close deletes the file; references to it stay valid through git history", () => {
    const dir = repo("dir");
    quiet(() => runNewPending("Costos", "es", opts(dir)));
    quiet(() => runNewPending("Plazos", "es", opts(dir)));
    commit(dir, "pending");
    edit(dir, "docs/diseno-vigente.md", "## Alcance", "## Alcance\n\nVer P-costos y P-plazos.");
    quiet(() => runPendingClose("costos", opts(dir)));
    expect(fs.existsSync(path.join(dir, "docs/pendientes/costos.md"))).toBe(false);
    expect(quiet(() => runPendingList({ cwd: dir })).map((i) => i.id)).toEqual(["P-plazos"]);
    expect(errors(dir)).toEqual([]);
    edit(dir, "docs/diseno-vigente.md", "P-plazos", "P-plazo");
    expect(errors(dir)).toEqual([expect.stringMatching(/^docs\/diseno-vigente\.md:\d+ \[broken-ref\]$/)]);
  });

  it("the prompt links the open items of the folder", () => {
    const dir = repo("dir");
    quiet(() => runNewPending("Costos", "es", opts(dir)));
    expect(loadProjectInfo(dir)?.pendings).toEqual([{ id: "P-costos", file: "docs/pendientes/costos.md", line: 1, title: "Costos" }]);
  });

  it("each log entry is its own file; a committed entry that is edited or deleted is an error", () => {
    const dir = repo("dir");
    const first = quiet(() => runNewLogEntry("Reunión con el proveedor", "es", opts(dir)));
    const second = quiet(() => runNewLogEntry("Reunión con el proveedor", "es", opts(dir)));
    expect([first, second]).toEqual(["docs/bitacora/2026-03-09-reunion-con-el-proveedor.md", "docs/bitacora/2026-03-09-reunion-con-el-proveedor-2.md"]);
    edit(dir, first, "- TODO: qué se comprobó, y cómo o con qué fuente.", "- Límite de 100 por minuto (correo)");
    commit(dir, "log");
    expect(errors(dir)).toEqual([]);
    expect(quiet(() => runLog({ cwd: dir, today: TODAY }))).toEqual([
      expect.objectContaining({ title: "Reunión con el proveedor", owner: "Jane Doe", verified: ["Límite de 100 por minuto (correo)"], unverified: [] }),
      expect.objectContaining({ file: second, verified: [] }),
    ]);

    edit(dir, first, "100", "200");
    commit(dir, "edit");
    fs.rmSync(path.join(dir, second));
    commit(dir, "delete");
    expect(errors(dir).sort()).toEqual([`${first}:1 [log-append-only]`, `${second}:- [log-append-only]`].sort());
  });

  it("log-entry: a real date is required and a missing owner is a warning", () => {
    const dir = repo("dir");
    const file = quiet(() => runNewLogEntry("X", "es", opts(dir)));
    edit(dir, file, `date: ${TODAY}`, "date: ayer");
    edit(dir, file, "owner: Jane Doe", "owner: TODO");
    expect(errors(dir)).toEqual([`${file}:2 [log-entry]`]);
    expect(warnings(dir)).toEqual([`${file}:3 [log-entry]`]);
  });
});

describe("log in a single file", () => {
  it("new entrada appends without touching earlier lines, so log-append-only still passes", () => {
    const dir = repo();
    quiet(() => runNewLogEntry("Primera", "es", opts(dir)));
    commit(dir, "1");
    quiet(() => runNewLogEntry(undefined, "es", opts(dir, { today: "2026-03-20" })));
    commit(dir, "2");
    expect(errors(dir)).toEqual([]);
    const entries = quiet(() => runLog({ cwd: dir, all: true }));
    expect(entries.map((e) => `${e.date} ${e.title} ${e.owner}`)).toEqual(["2026-03-09 Primera Jane Doe", "2026-03-20  Jane Doe"]);
    expect(quiet(() => runLog({ cwd: dir, since: "5d", today: "2026-03-21" })).map((e) => e.date)).toEqual(["2026-03-20"]);
  });

  it("parses old entries without title or owner, and the English headings", () => {
    const text = "---\nid: LOG\nowner: Ana\n---\n\n# Log\n\n## 2026-01-02\n\n### Verified\n- a `code`\n\n### Unverified\n- b\n\n## 2026-01-03: Second\n\n- owner: Bo\n\n### Verified\n- TODO: x\n";
    expect(parseLogFile("LOG.md", text)).toEqual([
      { date: "2026-01-02", title: "", owner: "Ana", verified: ["a `code`"], unverified: ["b"], file: "LOG.md", line: 8 },
      { date: "2026-01-03", title: "Second", owner: "Bo", verified: [], unverified: [], file: "LOG.md", line: 16 },
    ]);
  });

  it("parseSince takes days, weeks, months and dates", () => {
    expect(parseSince("30d", "2026-03-31")).toBe("2026-03-01");
    expect(parseSince("2w", "2026-03-15")).toBe("2026-03-01");
    expect(parseSince("1m", "2026-03-15")).toBe("2026-02-15");
    expect(parseSince("2026-01-01", "2026-03-15")).toBe("2026-01-01");
    expect(() => parseSince("ayer", "2026-03-15")).toThrow(UsageError);
  });
});

describe("exit codes of the workflow commands", () => {
  const bin = path.join(import.meta.dirname, "..", "dist", "cli.js");
  const run = (dir: string, args: string[]) => spawnSync(process.execPath, [bin, ...args], { cwd: dir, encoding: "utf-8" }).status;

  it("0 ok, 1 unticked boxes, 2 unknown items, invalid input or no project", () => {
    const empty = tmpDir();
    expect([["pending", "list"], ["pending", "close", "P-01"], ["log"], ["new", "entrada", "x"]].map((a) => run(empty, a))).toEqual([2, 2, 2, 2]);
    expect(run(empty, ["spec", "close", "x"])).toBe(2);
    expect(run(empty, ["spec", "list"])).toBe(0);
    expect(run(empty, ["new", "spec", "!!"])).toBe(2);
    expect(run(empty, ["new", "spec", "Tarea"])).toBe(0);
    expect(run(empty, ["spec", "close", "tarea"])).toBe(1);
    expect(run(empty, ["spec", "close", "tarea", "--force"])).toBe(0);
    expect(run(empty, ["init", "--layout", "folders"])).toBe(2);

    const dir = repo();
    expect(run(dir, ["log", "--since", "ayer"])).toBe(2);
    expect(run(dir, ["pending", "close", "P-01"])).toBe(2);
    expect(run(dir, ["new", "pendiente", "x"])).toBe(0);
    expect(run(dir, ["pending", "list", "--json"])).toBe(0);
    expect(run(dir, ["pending", "close", "1"])).toBe(0);
  });
});

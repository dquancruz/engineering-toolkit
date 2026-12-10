import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { runCheck } from "../../src/commands/check.js";
import { loadConfig } from "../../src/config.js";
import { UsageError } from "../../src/errors.js";
import { runIndex } from "../../src/commands/index-cmd.js";
import { runInit } from "../../src/commands/init.js";
import { runNewLogEntry } from "../../src/commands/log.js";
import { captureConsole, tmpDir } from "../helpers.js";
import { TODAY, accept, commit, edit, git, gitProject, newAdr, read, write } from "./helpers.js";

const head = (dir: string) => git(dir, "rev-parse", "HEAD").trim();

function setExceptions(dir: string, exceptions: unknown): void {
  const config = JSON.parse(read(dir, ".engkit.json")) as Record<string, unknown>;
  write(dir, ".engkit.json", JSON.stringify({ ...config, exceptions }, null, 2) + "\n");
}

/** ADR-0001 accepted, then its body edited in a commit. Returns the commit of the edit. */
function editedAcceptedAdr(): { dir: string; adr: string; sha: string } {
  const dir = gitProject();
  const adr = newAdr(dir, "Usar PostgreSQL");
  commit(dir, "add adr");
  accept(dir, "ADR-0001");
  commit(dir, "accept adr");
  edit(dir, adr, "## Decisión\n", "## Decisión\n\nTypo corregido.\n");
  commit(dir, "fix typo");
  return { dir, adr, sha: head(dir) };
}

const rules = (findings: { rule: string }[]) => findings.map((f) => f.rule);

describe(".engkit.json: exceptions", () => {
  const valid = { rule: "adr-immutable", file: "docs/adr/0001-x.md", commit: "abc1234", reason: "Typo" };

  it("reads valid entries and trims the reason", () => {
    const dir = tmpDir();
    write(dir, ".engkit.json", JSON.stringify({ exceptions: [{ ...valid, reason: "  Typo  " }] }));
    expect(loadConfig(dir).exceptions).toEqual([valid]);
  });

  it("rejects bad entries", () => {
    const dir = tmpDir();
    for (const bad of [
      {},
      [valid, "x"],
      [{ ...valid, rule: "status-date" }],
      [{ ...valid, commit: "abc" }],
      [{ ...valid, commit: "ABC1234" }],
      [{ ...valid, reason: " " }],
      [{ ...valid, reason: undefined }],
      [{ ...valid, file: "../x.md" }],
      [{ ...valid, line: 3 }],
    ]) {
      write(dir, ".engkit.json", JSON.stringify({ exceptions: bad }));
      expect(() => loadConfig(dir), JSON.stringify(bad)).toThrow(UsageError);
    }
  });
});

describe("check with exceptions", () => {
  it("without an exception, the edit of an accepted ADR is an error", () => {
    const { dir } = editedAcceptedAdr();
    expect(rules(runCheck("es", { cwd: dir }).errors)).toEqual(["adr-immutable"]);
  });

  it("an exception turns it into an exception warning with the reason, also with --strict", () => {
    const { dir, adr, sha } = editedAcceptedAdr();
    setExceptions(dir, [{ rule: "adr-immutable", file: adr, commit: sha.slice(0, 7), reason: "Typo in the decision" }]);
    for (const strict of [false, true]) {
      const result = runCheck("es", { cwd: dir, strict });
      expect(result.ok).toBe(true);
      expect(result.errors).toEqual([]);
      expect(rules(result.warnings)).toEqual(["exception"]);
      const w = result.warnings[0]!;
      expect(w.file).toBe(adr);
      expect(w.message).toContain("adr-immutable excepted for commit " + sha.slice(0, 7));
      expect(w.message).toContain("Typo in the decision");
      expect(w.message).toMatch(/body changed/);
    }
  });

  it("matches the full commit id too", () => {
    const { dir, adr, sha } = editedAcceptedAdr();
    setExceptions(dir, [{ rule: "adr-immutable", file: adr, commit: sha, reason: "Typo" }]);
    expect(runCheck("es", { cwd: dir }).ok).toBe(true);
  });

  it("covers only that commit: a later edit is an error again", () => {
    const { dir, adr, sha } = editedAcceptedAdr();
    setExceptions(dir, [{ rule: "adr-immutable", file: adr, commit: sha, reason: "Typo" }]);
    commit(dir, "exception");
    edit(dir, adr, "Typo corregido.", "Otra cosa.");
    commit(dir, "another edit");
    const result = runCheck("es", { cwd: dir });
    expect(rules(result.errors)).toEqual(["adr-immutable"]);
    expect(rules(result.warnings)).toEqual(["exception"]);
    expect(result.errors[0]!.message).toContain(`changed in ${head(dir).slice(0, 7)}`);
  });

  it("does not cover an edit in the working tree, nor another rule or file", () => {
    const { dir, adr, sha } = editedAcceptedAdr();
    setExceptions(dir, [
      { rule: "adr-immutable", file: adr, commit: sha, reason: "Typo" },
      { rule: "log-append-only", file: adr, commit: sha, reason: "Wrong rule" },
      { rule: "adr-immutable", file: "docs/adr/0002-otro.md", commit: sha, reason: "Wrong file" },
    ]);
    edit(dir, adr, "Typo corregido.", "Sin commit.");
    const result = runCheck("es", { cwd: dir });
    expect(result.errors.map((f) => f.message).join()).toMatch(/changed in working tree/);
    expect(rules(result.warnings).sort()).toEqual(["exception", "exception-unused", "exception-unused"]);
  });

  it("warns about an exception that matches nothing, and --strict fails on it", () => {
    const dir = gitProject();
    setExceptions(dir, [{ rule: "adr-immutable", file: "docs/adr/0001-x.md", commit: "abc1234", reason: "Old" }]);
    const result = runCheck("es", { cwd: dir });
    expect(result.ok).toBe(true);
    expect(rules(result.warnings)).toEqual(["exception-unused"]);
    expect(result.warnings[0]!.file).toBe(".engkit.json");
    expect(runCheck("es", { cwd: dir, strict: true }).ok).toBe(false);
  });

  it("covers an edited line of the log, and later appends still pass", () => {
    const dir = gitProject();
    write(dir, "BITACORA.md", read(dir, "BITACORA.md") + "\n## 2026-03-09\n\n### Verificado\n- Uno.\n");
    commit(dir, "entry");
    edit(dir, "BITACORA.md", "- Uno.", "- Uno, corregido.");
    commit(dir, "edit entry");
    setExceptions(dir, [{ rule: "log-append-only", file: "BITACORA.md", commit: head(dir), reason: "Wrong number" }]);
    write(dir, "BITACORA.md", read(dir, "BITACORA.md") + "\n## 2026-03-10\n\n### Verificado\n- Dos.\n");
    commit(dir, "another entry");
    let result = runCheck("es", { cwd: dir, strict: true });
    expect(result.errors).toEqual([]);
    expect(rules(result.warnings)).toEqual(["exception"]);

    edit(dir, "BITACORA.md", "- Dos.", "- Dos, editado.");
    result = runCheck("es", { cwd: dir });
    expect(rules(result.errors)).toEqual(["log-append-only"]);
  });

  it("folder layout: covers an edited entry, and a later edit is an error again", () => {
    const dir = tmpDir();
    git(dir, "init", "-q", "-b", "main");
    captureConsole(() => runInit("es", { cwd: dir, owner: "Jane Doe", today: TODAY, layout: "dir" }));
    const entry = captureConsole(() => runNewLogEntry("Primera", "es", { cwd: dir, owner: "Jane Doe", today: TODAY })).result as string;
    commit(dir, "entry");
    write(dir, entry, read(dir, entry) + "\nCorregido.\n");
    commit(dir, "edit entry");
    setExceptions(dir, [{ rule: "log-append-only", file: entry, commit: head(dir), reason: "Missing detail" }]);
    let result = runCheck("es", { cwd: dir, strict: true });
    expect(result.errors).toEqual([]);
    expect(rules(result.warnings)).toEqual(["exception"]);

    write(dir, entry, read(dir, entry) + "\nOtra vez.\n");
    result = runCheck("es", { cwd: dir });
    expect(rules(result.errors)).toEqual(["log-append-only"]);
  });

  it("covers a deleted ADR (adr-deleted)", () => {
    const dir = gitProject();
    const adr = newAdr(dir, "Borrador");
    commit(dir, "add adr");
    fs.rmSync(path.join(dir, adr));
    captureConsole(() => runIndex("es", { cwd: dir }));
    commit(dir, "delete adr");
    expect(rules(runCheck("es", { cwd: dir }).warnings)).toContain("adr-deleted");
    setExceptions(dir, [{ rule: "adr-deleted", file: adr, commit: head(dir), reason: "Created by mistake" }]);
    const result = runCheck("es", { cwd: dir, strict: true });
    expect(result.errors.map((f) => `${f.rule} ${f.message}`)).toEqual([]);
    expect(rules(result.warnings)).toEqual(["exception"]);
  });

  it("does not report unused exceptions without full history", () => {
    const { dir, adr, sha } = editedAcceptedAdr();
    setExceptions(dir, [{ rule: "adr-immutable", file: adr, commit: sha, reason: "Typo" }]);
    commit(dir, "exception");
    const clone = tmpDir();
    git(clone, "clone", "-q", "--depth", "1", `file://${dir}`, ".");
    const result = runCheck("es", { cwd: clone });
    expect(rules(result.warnings)).not.toContain("exception-unused");
    expect(rules(result.warnings)).toContain("git-history");
  });
});

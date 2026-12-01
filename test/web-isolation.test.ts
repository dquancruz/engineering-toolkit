import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { tmpDir } from "./helpers.js";

// web/ is a separate package: it must not reach the CLI's tarball or its dependencies.
const root = path.join(import.meta.dirname, "..");
const json = (file: string) => JSON.parse(fs.readFileSync(path.join(root, file), "utf-8")) as Record<string, any>;

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

/** A hash of the names, modification times and contents of everything under `dir`: a rebuild with the same output still changes it. */
function hashTree(dir: string): string {
  const hash = createHash("sha256");
  const walk = (current: string) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const file = path.join(current, entry.name);
      if (entry.isDirectory()) walk(file);
      else hash.update(`${path.relative(dir, file)}\0${fs.statSync(file).mtimeMs}\0`).update(fs.readFileSync(file));
    }
  };
  walk(dir);
  return hash.digest("hex");
}

/**
 * The versioned files of the repository, copied to a temporary folder without the scripts of package.json.
 * npm 10 runs "prepare" (the build) on `npm pack` even with --ignore-scripts, and that would rewrite dist/ while
 * other tests start the CLI from it.
 */
function packableCopy(): string {
  const copy = tmpDir();
  dirs.push(copy);
  const listed = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf-8" }).split("\0").filter((f) => f !== "");
  for (const file of listed) {
    const from = path.join(root, file);
    if (!fs.existsSync(from)) continue; // deleted and not committed yet
    fs.mkdirSync(path.dirname(path.join(copy, file)), { recursive: true });
    fs.copyFileSync(from, path.join(copy, file));
  }
  const manifest = path.join(copy, "package.json");
  const { scripts: _scripts, ...rest } = JSON.parse(fs.readFileSync(manifest, "utf-8")) as Record<string, unknown>;
  fs.writeFileSync(manifest, JSON.stringify(rest, null, 2));
  return copy;
}

describe("web/ stays out of the engkit package", () => {
  it("is not in the npm tarball, and packing never touches dist/ of the repository", { timeout: 120_000 }, () => {
    const dist = path.join(root, "dist");
    const before = hashTree(dist);
    const copy = packableCopy();
    expect(json("package.json")["scripts"]["prepare"]).toBeDefined(); // the reason for the copy
    expect(JSON.parse(fs.readFileSync(path.join(copy, "package.json"), "utf-8"))["scripts"]).toBeUndefined();

    const out = execFileSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], {
      cwd: copy,
      encoding: "utf-8",
      shell: process.platform === "win32",
    });
    const files = (Object.values(JSON.parse(out) as object)[0] as { files: { path: string }[] }).files.map((f) => f.path);
    expect(files).toContain("package.json");
    expect(files.filter((f) => f === "web" || f.startsWith("web/"))).toEqual([]);
    expect(hashTree(dist)).toBe(before);
    // nothing was built, not even in the copy
    expect(fs.existsSync(path.join(copy, "dist"))).toBe(false);
  });

  it("is not a workspace and shares no dependency declaration", () => {
    const cli = json("package.json");
    expect(cli["workspaces"]).toBeUndefined();
    expect(cli["files"]).not.toContain("web");
    expect(Object.keys(cli["dependencies"])).not.toContain("preact");
  });

  it("is private and carries the same version", () => {
    expect(json("web/package.json")).toMatchObject({ private: true, version: json("package.json")["version"] });
  });
});

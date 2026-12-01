import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ACCEPTED, packageDir, REVIEWED } from "../licenses.js";

const lock = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "..", "package-lock.json"), "utf-8")) as {
  packages: Record<string, { dev?: boolean; license?: string }>;
};
const production = Object.entries(lock.packages)
  .filter(([key, entry]) => key !== "" && !entry.dev)
  .map(([key, entry]) => ({ name: key.replace(/^.*node_modules\//, ""), license: entry.license }));

describe("licences of the web app's dependencies", () => {
  it("are accepted, or reviewed one by one", () => {
    const unknown = production.filter((p) => {
      const reviewed = REVIEWED[p.name];
      return reviewed ? reviewed.declared !== p.license : !ACCEPTED.includes(p.license ?? "");
    });
    expect(unknown).toEqual([]);
  });

  it("has no reviewed entry that is no longer used", () => {
    const names = new Set(production.map((p) => p.name));
    expect(Object.keys(REVIEWED).filter((name) => !names.has(name))).toEqual([]);
  });
});

describe("packageDir", () => {
  it("finds the package of a module, also nested, scoped or on Windows", () => {
    expect(packageDir("/app/node_modules/a/node_modules/@s/b/dist/x.js", "/app")).toBe("/app/node_modules/a/node_modules/@s/b");
    expect(packageDir("C:\\app\\node_modules\\a\\x.js", "C:/app")).toBe("C:/app/node_modules/a");
    expect(packageDir("/app/src/main.tsx", "/app")).toBeNull();
  });

  it("assigns the bundler's helpers to their package", () => {
    expect(packageDir("\0vite/preload-helper.js", "/app")?.replaceAll("\\", "/")).toBe("/app/node_modules/vite");
  });
});

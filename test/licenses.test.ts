import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.join(import.meta.dirname, "..");
const read = (file: string) => fs.readFileSync(path.join(root, file), "utf-8");
const json = (file: string) => JSON.parse(read(file)) as Record<string, any>;

// Compatible with distributing engkit under Apache-2.0. Another value needs a review before it is added here.
const ACCEPTED = ["Apache-2.0", "BSD-3-Clause", "ISC", "MIT", "Unlicense"];

describe("licence of engkit", () => {
  it("is the Apache License 2.0, in both packages", () => {
    for (const file of ["package.json", "web/package.json"]) {
      expect(json(file), file).toMatchObject({ license: "Apache-2.0", author: "Daniel Quan Cruz" });
    }
    expect(read("LICENSE")).toMatch(/Apache License\r?\n\s+Version 2\.0, January 2004/);
    expect(read("LICENSE")).toContain("END OF TERMS AND CONDITIONS");
    expect(read("NOTICE")).toContain("Copyright 2026 Daniel Quan Cruz");
    // npm adds LICENSE to the tarball by itself, but not NOTICE
    expect(json("package.json")["files"]).toContain("NOTICE");
  });

  it("is compatible with every production dependency", () => {
    const packages = json("package-lock.json")["packages"] as Record<string, { dev?: boolean; license?: string }>;
    const other = Object.entries(packages).filter(([key, p]) => key !== "" && !p.dev && !ACCEPTED.includes(p.license ?? ""));
    expect(other.map(([key, p]) => `${key}: ${p.license}`)).toEqual([]);
  });
});

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { scanPayload } from "../../src/ai/payload.js";
import { LITERAL, fakeToken, src } from "./fixtures.js";

const ROOT = path.join(import.meta.dirname, "..", "..");

/** Every file under test/ai, relative to the repository, with `/` as on a diff. */
const files = fs
  .readdirSync(import.meta.dirname, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => path.relative(ROOT, path.join(entry.parentPath, entry.name)).replaceAll(path.sep, "/"))
  .sort();

/** The findings of `engkit ai` on a diff that adds `text` as the content of `file`. */
function findings(file: string, text: string): string[] {
  const added = text.split(/\r?\n/).map((line) => `+${line}`);
  const section = { title: "Diff", label: file, file, text: added.join("\n") };
  return scanPayload([section], []).map((f) => `${file}:${f.line} ${f.kind}`);
}

describe("the files of test/ai", () => {
  it("hold nothing that engkit ai would block (build such values with fixtures.ts)", () => {
    expect(files).toEqual(expect.arrayContaining(["test/ai/fixtures.ts", "test/ai/fixtures-scan.test.ts", "test/ai/payload.test.ts"]));
    expect(files.flatMap((file) => findings(file, fs.readFileSync(path.join(ROOT, file), "utf-8")))).toEqual([]);
  });

  it("would be reported if they held such a value", () => {
    for (const line of [fakeToken("z"), src(`const password~ = "${LITERAL}";`)]) {
      expect(findings("test/ai/example.test.ts", line)).not.toEqual([]);
    }
  });
});

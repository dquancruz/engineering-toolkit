import { describe, expect, it } from "vitest";
import { isEnvPath, isLockfile } from "../../src/ai/exclude.js";
import { collectChanges } from "../../src/ai/diff.js";
import { scanLines, scanForSecrets } from "../../src/prompt/secrets.js";
import { git } from "../git-helpers.js";
import { aiRepo, commitAll, stage, write } from "./helpers.js";

const LITERAL = "abcd1234efgh5678ijkl";
const allowed = (line: string) => scanLines([line], [], { allowEnvReferences: true });

describe("environment references are not secrets (closed list)", () => {
  it.each([
    "const apiKey = process.env.ANTHROPIC_API_KEY;",
    "  apiKey: process.env.API_KEY,",
    "+const secretToken = import.meta.env.VITE_SECRET_TOKEN",
    'secret_key = os.environ["SECRET_KEY"]',
    "secret_key = os.environ.get('SECRET_KEY')",
    'client_secret=os.environ.get("CLIENT_SECRET"))',
    'password = os.getenv("DB_PASSWORD")',
    "const options = { token: process.env.GITHUB_TOKEN };",
  ])("allows %s", (line) => {
    expect(allowed(line)).toEqual([]);
  });

  it.each([
    ["a literal", `const apiKey = "${LITERAL}";`],
    ["an unquoted literal", `API_KEY=${LITERAL}`],
    ["a quoted reference, which is a literal", 'const apiKey = "process.env.API_KEY";'],
    ["a literal concatenated to a reference", `const apiKey = process.env.PREFIX + "${LITERAL}";`],
    ["a concatenation without spaces", `const apiKey = process.env.PREFIX+"x"`],
    ["a literal fallback", `const apiKey = process.env.API_KEY ?? "${LITERAL}";`],
    ["an or fallback", `const apiKey = process.env.API_KEY || "${LITERAL}"`],
    ["a default argument", `api_key = os.environ.get("API_KEY", "${LITERAL}")`],
    ["a getenv default", `password_value = os.environ.get("X", "${LITERAL}")`],
    ["another object", "apiKey: options.apiKey,"],
    ["a longer member chain", "const apiKey = process.env.nested.value1234;"],
    ["something that only starts alike", "const apiKey = process.environment_value;"],
    ["a literal that starts alike", `const apiKey = process_env_${LITERAL}`],
    ["a second literal on the line", `const token = process.env.A; const secret = "${LITERAL}";`],
  ])("still blocks %s", (_name, line) => {
    expect(allowed(line)).not.toEqual([]);
  });

  it("still blocks a token pattern next to a reference", () => {
    const token = "ghp_" + "a".repeat(36);
    expect(allowed(`const apiKey = process.env.API_KEY; // ${token}`).map((f) => f.kind)).toContain("GitHub token");
  });

  it("still blocks a value of an .env file, even written like a reference", () => {
    const env = [{ name: "API_KEY", file: ".env", value: "process.env.REALVALUE" }];
    expect(scanLines(["const apiKey = process.env.REALVALUE;"], env, { allowEnvReferences: true })).toMatchObject([
      { kind: "value from an .env file", excerpt: ".env:API_KEY" },
    ]);
  });

  it("does not change engkit prompt", () => {
    expect(scanForSecrets({ context: "const apiKey = process.env.ANTHROPIC_API_KEY;" })).toHaveLength(1);
  });
});

describe("fixed exclusions", () => {
  it("knows .env files and lockfiles by name", () => {
    for (const f of [".env", ".env.example", ".ENV.local", "a/b/.env.production", ".envrc", ".env/secrets.txt"]) expect(isEnvPath(f)).toBe(true);
    for (const f of ["env.ts", "src/environment.ts", "a.env.md"]) expect(isEnvPath(f)).toBe(false);
    for (const f of ["package-lock.json", "web/package-lock.json", "yarn.lock", "go.sum", "Cargo.lock"]) expect(isLockfile(f)).toBe(true);
    for (const f of ["package.json", "my-yarn.lock.md"]) expect(isLockfile(f)).toBe(false);
  });

  it("leaves out .env files, renames included, lockfiles and binaries", () => {
    const dir = aiRepo();
    commitAll(dir, "chore: add settings", { ".env.local": "A=1\nB=2\nC=3\n", "old.txt": "x\ny\nz\n" });
    git(dir, ["mv", ".env.local", "settings.txt"]);
    git(dir, ["mv", "old.txt", ".env.new"]);
    stage(dir, {
      ".env": "TOKEN=fromenvfile\n",
      "sub/.env.example": "A=\n",
      "package-lock.json": '{"lock": true}\n',
      "logo.bin": Buffer.from([0, 1, 2, 0, 255]),
      "src/a file ü.ts": "export const a = 1;\n",
    });
    const changes = collectChanges(dir, ["--cached"], true);
    expect(changes.files.map((f) => f.path)).toEqual(["src/a file ü.ts"]);
    expect(changes.omitted).toEqual([
      { path: "logo.bin", reason: "binary" },
      { path: "package-lock.json", reason: "lockfile" },
    ]);
    expect(changes.envFiles).toEqual(expect.arrayContaining([".env", "sub/.env.example", ".env.local", "settings.txt", "old.txt", ".env.new"]));
    expect(changes.files[0]!.patch).toContain("+export const a = 1;");
  });

  it("treats a binary forced to text as binary", () => {
    const dir = aiRepo();
    stage(dir, { ".gitattributes": "*.bin diff\n", "x.bin": Buffer.from([97, 0, 98, 10]) });
    expect(collectChanges(dir, ["--cached"], true).omitted).toEqual([{ path: "x.bin", reason: "binary" }]);
  });

  it("takes a file name as a name, not as a pattern", () => {
    const dir = aiRepo();
    stage(dir, { "[.]env": "one\n", ".env": "SECRET_VALUE=donotsend\n" });
    const changes = collectChanges(dir, ["--cached"], true);
    expect(changes.files.map((f) => f.path)).toEqual(["[.]env"]);
    expect(changes.files[0]!.patch).not.toContain("donotsend");
  });

  it("does not run external diff or textconv programs of the repository", () => {
    const dir = aiRepo();
    git(dir, ["config", "diff.external", "false-command-that-does-not-exist"]);
    git(dir, ["config", "diff.custom.textconv", "false-command-that-does-not-exist"]);
    write(dir, ".gitattributes", "*.txt diff=custom\n");
    stage(dir, { "a.txt": "plain\n" });
    expect(collectChanges(dir, ["--cached"], true).files[0]!.patch).toContain("+plain");
  });
});

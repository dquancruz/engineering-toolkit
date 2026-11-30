import { describe, expect, it } from "vitest";
import { isLockfile, isSensitivePath } from "../../src/ai/exclude.js";
import { collectChanges } from "../../src/ai/diff.js";
import { scanPayload, type Section } from "../../src/ai/payload.js";
import { scanForSecrets, type EnvValue } from "../../src/prompt/secrets.js";
import { git } from "../git-helpers.js";
import { DASHED_VALUE, LITERAL, NUMBER_VALUE, fakeToken, src } from "./fixtures.js";
import { aiRepo, commitAll, stage, write } from "./helpers.js";

const patch = (file: string, line: string, oldFile?: string): Section => ({
  title: "Diff",
  label: `diff of ${file}`,
  text: `+${line}`,
  file,
  ...(oldFile ? { oldFile } : {}),
});
const scan = (file: string, line: string, env: EnvValue[] = []) => scanPayload([patch(file, line)], env);
/** Rows of [file or name, example line], with the lines passed through `src`. */
const examples = (rows: [string, string][]) => rows.map(([first, line]) => [first, src(line)] as const);

describe("in code files an unquoted reference is not a secret assignment", () => {
  it.each(
    examples([
      ["a.ts", "const apiKey~ = process.env.ANTHROPIC_API_KEY;"],
      ["a.ts", "  max_tokens~: request.maxTokens,"],
      ["a.ts", "const maxTokens~ = config.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS[request.command];"],
      ["a.tsx", "<Field apiKey~={settings.apiKey} />; const token~ = options?.accessToken!;"],
      ["a.js", "  apiKey~: settings.apiKey,"],
      ["a.mjs", "const token~ = await getAccessTokenFromVault();"],
      ["a.cjs", "const secret~ = loadSecretFromStore(name, 'utf-8')"],
      ["a.ts", "const secretToken~ = import.meta.env.VITE_SECRET_TOKEN"],
      ["a.ts", 'const apiKey~ = process.env["ANTHROPIC_API_KEY"] || undefined;'],
      ["a.py", 'secret_key~ = os.environ["SECRET_KEY"]'],
      ["a.py", 'password~ = os.getenv("DATABASE_PASSWORD")'],
      ["a.py", "api_key~=settings.api_key,  # from the settings"],
      ["a.go", "password~ := readPasswordFromFile(path)"],
      ["a.go", "if token~ == expectedTokenValue {"],
      ["A.java", "this.password~ = passwordEncoder.encode(rawPassword);"],
      ["A.cs", "var token~ = tokenProvider.GetToken(userId);"],
      ["a.rb", "secret_key~ = Rails.application.credentials.secret_key_base"],
      ["a.php", "$config = ['x' => 1]; token~ = build_token_for_user($user);"],
    ])
  )("%s: %s", (file, line) => {
    expect(scan(file, line)).toEqual([]);
  });

  it.each(
    examples([
      ["a literal", `const apiKey~ = "${LITERAL}";`],
      ["a single-quoted literal", `const apiKey~ = '${LITERAL}';`],
      ["a template literal", `const apiKey~ = \`${LITERAL}\`;`],
      ["an unquoted number", `const password~ = ${NUMBER_VALUE};`],
      ["a value that is not an identifier", `const password~ = ${DASHED_VALUE}`],
      ["a literal concatenated to a reference", `const apiKey~ = process.env.PREFIX + "${LITERAL}";`],
      ["a literal fallback", `const apiKey~ = process.env.API_KEY ?? "${LITERAL}";`],
      ["an or fallback", `const apiKey~ = process.env.API_KEY || "${LITERAL}"`],
      ["a literal argument", `const token~ = signToken("${LITERAL}");`],
      ["a default argument", `const apiKey~ = lookup(name, "${LITERAL}")`],
      ["a literal in a ternary", `const token~ = isTest ? "${LITERAL}" : other;`],
      ["a second literal on the line", `const token~ = a.b; const secret~ = "${LITERAL}";`],
      ["an assignment inside a string", `const url = "https://x.test/?token~=${LITERAL}";`],
      ["an assignment inside a comment", `// API_KEY~=${LITERAL}`],
      ["an assignment after code in a comment", `run(); /* token~: ${LITERAL} */`],
      ["a line of a block comment", ` * password~ = ${LITERAL}`],
      ["a chained assignment", `const apiKey~ = holder.password~=${LITERAL}`],
    ])
  )("still blocks %s", (_name, line) => {
    expect(scan("a.ts", line)).not.toEqual([]);
  });

  it.each(
    examples([
      ["a.py", `api_key~ = os.environ.get("API_KEY", "${LITERAL}")`],
      ["a.py", `# password~=${LITERAL}`],
      ["a.py", `connect("db password~=${LITERAL}")`],
      ["a.rb", `token~ = ENV.fetch("TOKEN", "${LITERAL}")`],
      ["a.php", `# secret~: ${LITERAL}`],
    ])
  )("still blocks in %s: %s", (file, line) => {
    expect(scan(file, line)).not.toEqual([]);
  });

  it.each([".env.sample.txt", "a.yaml", "a.yml", "a.ini", "a.properties", "a.toml", "a.conf", "a.json", "a.sh", "a.md", "Dockerfile", "a.ts.bak"])(
    "keeps the rule as it is in %s",
    (file) => {
      expect(scan(file, src("max_tokens~: request.maxTokens"))).toHaveLength(1);
      expect(scan(file, src(`api_key~=${LITERAL}`))).toHaveLength(1);
    }
  );

  it("keeps it strict for a rename from configuration, and outside a diff", () => {
    const line = src("token~: request.accessToken");
    expect(scanPayload([patch("a.ts", line, "a.yaml")], [])).toHaveLength(1);
    expect(scanPayload([patch("b.ts", line, "a.js")], [])).toEqual([]);
    expect(scanPayload([{ title: "Commits", label: "message of commit abc", text: line }], [])).toHaveLength(1);
  });

  it("keeps every other pattern and the .env values in code", () => {
    const token = fakeToken("a");
    expect(scan("a.ts", src(`const apiKey~ = process.env.API_KEY; // ${token}`)).map((f) => f.kind)).toContain("GitHub token");
    const env = [{ name: "API_KEY", file: ".env", value: "settings.realvalue" }];
    expect(scan("a.ts", src("const apiKey~ = settings.realvalue;"), env)).toMatchObject([{ kind: "value from an .env file" }]);
  });

  it("does not change engkit prompt", () => {
    expect(scanForSecrets({ context: src("const apiKey~ = process.env.ANTHROPIC_API_KEY;") })).toHaveLength(1);
  });
});

describe("fixed exclusions", () => {
  it("knows sensitive files and lockfiles by name", () => {
    const sensitive = [
      ".env", ".env.example", ".ENV.local", "a/b/.env.production", ".envrc", ".env/secrets.txt", "prod.env", "config/Prod.ENV",
      "prod.env.local", "a.env.md", "server.pem", "tls/server.KEY", "keys.p12", "cert.pfx", "id_rsa", "id_rsa.pub",
      ".ssh/id_ed25519", "id_ed25519_work", ".npmrc", "web/.npmrc", ".pypirc", "credentials.json", "credentials-prod.json",
      "gcp/Credentials_ci.json",
    ];
    for (const f of sensitive) expect(isSensitivePath(f), f).toBe(true);
    const fine = ["env.ts", "src/environment.ts", "keys.ts", "monkey.txt", "pem.md", "npmrc.md", "credentials.ts", "my-credentials.json", "ids/rsa.ts"];
    for (const f of fine) expect(isSensitivePath(f), f).toBe(false);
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
    expect(changes.sensitive).toEqual(expect.arrayContaining([".env", "sub/.env.example", ".env.local", "settings.txt", "old.txt", ".env.new"]));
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

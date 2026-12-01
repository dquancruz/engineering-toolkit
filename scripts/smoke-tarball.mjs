// Installs a packed engkit in an empty folder, as a user would, and runs its main commands.
//   usage: node scripts/smoke-tarball.mjs <engineering-toolkit-x.y.z.tgz>
// Dependencies come from the npm registry. Nothing outside a temporary folder is changed.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const tarball = process.argv[2];
if (!tarball || !fs.existsSync(tarball)) {
  console.error("usage: node scripts/smoke-tarball.mjs <file.tgz>");
  process.exit(2);
}
const windows = process.platform === "win32";
const root = fs.mkdtempSync(path.join(os.tmpdir(), "engkit-smoke-"));
const prefix = path.join(root, "prefix");
const project = path.join(root, "project");
fs.mkdirSync(project);
const gitconfig = path.join(root, "gitconfig");
fs.writeFileSync(gitconfig, "");
const env = { ...process.env, GIT_CONFIG_GLOBAL: gitconfig, GIT_CONFIG_NOSYSTEM: "1" };

/** Runs a program; on Windows npm and the installed command are .cmd files, which need a shell. */
function run(program, args, { cwd = project, status = 0, shell = false } = {}) {
  const options = { cwd, env, encoding: "utf-8", timeout: 180_000 };
  // quoted only when needed: npm.cmd looks for itself in the wrong folder if its bare name is quoted
  const quote = (text) => (/^[\w.:\\/-]+$/.test(text) ? text : `"${text}"`);
  const r = shell ? spawnSync([program, ...args].map(quote).join(" "), { ...options, shell }) : spawnSync(program, args, options);
  console.log(`$ ${path.basename(program)} ${args.join(" ")}  -> ${r.status}`);
  assert.equal(r.status, status, `${r.stdout ?? ""}${r.stderr ?? ""}${r.error?.message ?? ""}`);
  return r.stdout;
}

run("npm", ["install", "--global", "--prefix", prefix, "--no-audit", "--no-fund", path.resolve(tarball)], { cwd: root, shell: windows });
const installed = path.join(prefix, ...(windows ? [] : ["lib"]), "node_modules", "engineering-toolkit");
const command = windows ? path.join(prefix, "engkit.cmd") : path.join(prefix, "bin", "engkit");
const engkit = (args, options) => run(command, args, { shell: windows, ...options });

const manifest = JSON.parse(fs.readFileSync(path.join(installed, "package.json"), "utf-8"));
assert.equal(engkit(["--version"]).trim(), manifest.version);
assert.match(engkit(["--help"]), /scaffold/);
for (const file of ["LICENSE", "NOTICE"]) assert.ok(fs.existsSync(path.join(installed, file)), `the package has no ${file}`);

run("git", ["init", "-q"]);
engkit(["--lang", "en", "init", "--profile", "base,legacy,requirements,rebuild", "--owner", "Jane Doe"]);
engkit(["new", "adr", "Use Postgres", "--owner", "Jane Doe"]);
engkit(["index"]);
engkit(["check"]);
assert.match(engkit(["prompt", "--goal", "Add pagination", "--done", "the tests pass"]), /Add pagination/);

const templates = path.join(root, "templates");
fs.mkdirSync(path.join(templates, "app", "files"), { recursive: true });
fs.writeFileSync(path.join(templates, "app", "engkit-template.yaml"), "description: smoke\n");
fs.writeFileSync(path.join(templates, "app", "files", "README.md"), "# {{engkit.dest}}\n");
const created = path.join(root, "created");
engkit(["scaffold", "app", created, "--templates", templates, "--no-run"]);
assert.equal(fs.readFileSync(path.join(created, "README.md"), "utf-8"), "# created\n");

// the server is started without the .cmd file, so that it can be stopped on Windows too
const spec = path.join(root, "routes.json");
fs.writeFileSync(spec, JSON.stringify({ routes: [{ method: "GET", path: "/health", body: { ok: true } }] }));
const server = spawn(process.execPath, [path.join(installed, "dist", "cli.js"), "mock", spec, "--port", "0"], { env, stdio: ["ignore", "pipe", "inherit"] });
try {
  const url = await new Promise((resolve, reject) => {
    let output = "";
    const timer = setTimeout(() => reject(new Error(`the mock server did not start: ${output}`)), 30_000);
    server.stdout.on("data", (chunk) => {
      output += chunk;
      const found = /listening on (http:\/\/127\.0\.0\.1:\d+)/.exec(output);
      if (!found) return;
      clearTimeout(timer);
      resolve(found[1]);
    });
    server.once("exit", (code) => reject(new Error(`the mock server exited with ${code}: ${output}`)));
  });
  const body = await new Promise((resolve, reject) => {
    const request = http.get(`${url}/health`, { agent: false, timeout: 10_000 }, (response) => {
      let text = "";
      response.on("data", (chunk) => (text += chunk));
      response.on("end", () => resolve(text));
    });
    request.on("timeout", () => request.destroy(new Error("no answer from the mock server")));
    request.on("error", reject);
  });
  assert.deepEqual(JSON.parse(body), { ok: true });
  console.log(`GET ${url}/health  -> ${body}`);
} finally {
  server.kill("SIGKILL");
}

fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
console.log(`engkit ${manifest.version}: installed from the tarball and working.`);

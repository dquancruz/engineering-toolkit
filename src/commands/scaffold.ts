import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CONFIG_FILE, loadConfig } from "../config.js";
import { resolveOwner, todayISO } from "../docs/context.js";
import type { Lang } from "../i18n/index.js";
import { PromptCancelled, clackAsker, type Asker } from "../prompt/asker.js";
import { commandLine, describeCommands, runCommand, runsCode, type CommandRunner } from "../scaffold/commands.js";
import { conflicts, planFiles, substitute, writeFiles } from "../scaffold/files.js";
import { ScaffoldError, listTemplates, loadTemplate, type Template, type Variable } from "../scaffold/manifest.js";
import { visible } from "../text.js";
import { runInitProfiles } from "./init.js";
import { UsageError } from "../errors.js";

export interface ScaffoldOptions {
  templates?: string;
  var?: string[];
  owner?: string;
  dryRun?: boolean;
  /** False with `--no-run`. */
  run?: boolean;
  list?: boolean;
}

export interface ScaffoldDeps {
  cwd?: string;
  home?: string;
  today?: string;
  isTTY?: boolean;
  asker?: Asker;
  runCommand?: CommandRunner;
  out?: (line: string) => void;
  err?: (line: string) => void;
}

/** `--templates`, then `scaffold.templatesDir` of .engkit.json, then `~/.engkit/templates`. */
export function templatesDir(flag: string | undefined, cwd: string, home: string): { dir: string; from: string } {
  const expand = (value: string) => path.resolve(cwd, value.replace(/^~(?=$|[/\\])/, () => home));
  if (flag !== undefined) return { dir: expand(flag), from: "--templates" };
  const configured = loadConfig(cwd).scaffold?.templatesDir;
  if (configured !== undefined) return { dir: expand(configured), from: CONFIG_FILE };
  return { dir: path.join(home, ".engkit", "templates"), from: "default" };
}

function check(variable: Variable, value: string): string | null {
  if (/[\p{Cc}\p{Zl}\p{Zp}]/u.test(value)) return "it must be one line without control characters";
  if (variable.pattern !== undefined && !new RegExp(`^(?:${variable.pattern})$`, "u").test(value)) return `it must match ${variable.pattern}`;
  return null;
}

/** The value of every variable: `--var`, then the answer at a terminal, then the default. */
async function values(
  template: Template,
  builtins: Map<string, string>,
  given: string[],
  ask: Asker | null
): Promise<Map<string, string>> {
  const flags = new Map<string, string>();
  for (const item of given) {
    const at = item.indexOf("=");
    if (at < 1) throw new ScaffoldError(`--var "${visible(item)}" must look like name=value.`);
    const name = item.slice(0, at);
    if (!template.manifest.variables.some((v) => v.name === name)) {
      throw new ScaffoldError(`--var "${visible(name)}": the template has no such variable.`);
    }
    flags.set(name, item.slice(at + 1));
  }

  const out = new Map(builtins);
  const missing: string[] = [];
  for (const variable of template.manifest.variables) {
    // a default may use the values engkit fills in
    const fallback = variable.default === undefined ? undefined : substitute(variable.default, builtins, `default of "${variable.name}"`);
    let value = flags.get(variable.name);
    if (value === undefined && ask) {
      for (;;) {
        value = await ask.text({
          message: visible(variable.description ? `${variable.name}: ${variable.description}` : variable.name),
          ...(fallback !== undefined ? { initialValue: fallback } : {}),
        });
        value = value ?? "";
        const problem = value === "" && fallback !== "" ? "a value is needed" : check(variable, value);
        if (problem === null) break;
        ask.note(visible(problem), variable.name);
      }
    }
    value ??= fallback;
    if (value === undefined) {
      missing.push(variable.name);
      continue;
    }
    const problem = check(variable, value);
    if (problem !== null) throw new ScaffoldError(`variable "${variable.name}" = "${visible(value)}": ${visible(problem)}. Set it with --var ${variable.name}=<value>.`);
    out.set(variable.name, value);
  }
  if (missing.length > 0) throw new ScaffoldError(`missing value for: ${missing.join(", ")}. Use --var <name>=<value>.`);
  return out;
}

/** With "init", the destination must be new or empty, so init cannot change a file that already exists. */
function isEmpty(dir: string): boolean {
  return !fs.existsSync(dir) || (fs.statSync(dir).isDirectory() && fs.readdirSync(dir).every((n) => n === ".git"));
}

/** An invalid .engkit.json of the template must be found before writing, not when init reads it. */
function checkConfig(content: Buffer): void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "engkit-scaffold-"));
  try {
    fs.writeFileSync(path.join(dir, CONFIG_FILE), content);
    loadConfig(dir);
  } catch (e) {
    throw new ScaffoldError(`the template's ${CONFIG_FILE} is not valid: ${visible((e as Error).message)}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** `engkit scaffold`. Exit code: 0 ok, 1 something exists or a command failed, 2 bad input, 130 cancelled. */
export async function runScaffold(
  lang: Lang,
  name: string | undefined,
  destination: string | undefined,
  options: ScaffoldOptions,
  deps: ScaffoldDeps = {}
): Promise<number> {
  const cwd = deps.cwd ?? process.cwd();
  const out = deps.out ?? ((l: string) => console.log(l));
  const err = deps.err ?? ((l: string) => console.error(l));
  const isTTY = deps.isTTY ?? Boolean(process.stdin.isTTY && process.stderr.isTTY);
  const asker = () => deps.asker ?? clackAsker();

  try {
    const source = templatesDir(options.templates, cwd, deps.home ?? os.homedir());
    out(`templates: ${visible(source.dir)} (${source.from})`);
    if (options.list) {
      const list = listTemplates(source.dir);
      if (list.length === 0) out("no templates found.");
      for (const t of list) out(`  ${visible(t.name)}${t.description ? `  ${visible(t.description)}` : ""}`);
      return 0;
    }
    if (name === undefined || destination === undefined) throw new ScaffoldError("usage: engkit scaffold <template> <destination> (or --list).");

    const template = loadTemplate(source.dir, name);
    const { manifest } = template;
    const target = path.resolve(cwd, destination);
    const inside = path.relative(template.dir, target);
    if (inside === "" || (!inside.startsWith("..") && !path.isAbsolute(inside))) {
      throw new ScaffoldError("the destination cannot be inside the template.");
    }
    const owner = resolveOwner(options.owner, cwd);
    const builtins = new Map([
      ["dest", path.basename(target)],
      ["date", deps.today ?? todayISO()],
      ["owner", owner],
    ]);
    const files = planFiles(template.dir, await values(template, builtins, options.var ?? [], isTTY ? asker() : null));
    if (files.length === 0 && !manifest.init) throw new ScaffoldError("the template has no files.");
    const config = files.find((f) => f.path.toLowerCase() === CONFIG_FILE);
    if (manifest.init && config) checkConfig(config.content);

    const blocked = conflicts(target, files);
    if (blocked.length === 0 && manifest.init && !isEmpty(target)) {
      blocked.push(`the template runs "engkit init", so ${destination} must be new or empty`);
    }
    const initLine = manifest.init
      ? `engkit init --profile ${manifest.init.profiles.join(",")}${manifest.init.extras ? ` --with ${manifest.init.extras.join(",")}` : ""}`
      : null;
    const run = options.run !== false;

    if (options.dryRun) {
      for (const f of files) out(`would create  ${visible(f.path)}${runsCode(f) ? "  (can run code)" : ""}`);
      if (initLine) out(`would run     ${initLine}  (existing files are skipped)`);
      if (manifest.commands.length > 0) {
        out(run ? "would ask before running:" : "would not run (--no-run):");
        out(describeCommands(manifest.commands, files));
      }
    }
    if (blocked.length > 0) {
      for (const b of blocked) err(`conflict: ${visible(b)}`);
      err("error: nothing was created.");
      return 1;
    }
    if (options.dryRun) return 0;

    writeFiles(target, files);
    for (const f of files) out(`created  ${visible(f.path)}${runsCode(f) ? "  (can run code: review it)" : ""}`);

    if (manifest.init) {
      out(`\n${initLine}`);
      let code = 1;
      try {
        code = await runInitProfiles(lang, {
          cwd: target,
          profiles: manifest.init.profiles,
          owner,
          interactive: isTTY,
          ...(deps.today !== undefined ? { today: deps.today } : {}),
          ...(manifest.init.agent !== undefined ? { agent: manifest.init.agent } : {}),
          ...(manifest.init.extras !== undefined ? { extras: manifest.init.extras } : {}),
        });
      } catch (e) {
        if (e instanceof PromptCancelled) {
          err('"engkit init" did not finish and no command was run. The files were created; finish "engkit init" in the destination.');
          throw e;
        }
        // anything else is a bug and must not look like a failed init
        if (!(e instanceof UsageError || (e as NodeJS.ErrnoException).syscall !== undefined)) throw e;
        err(`error: ${visible((e as Error).message)}`);
      }
      if (code !== 0) {
        err('error: "engkit init" did not finish, so no command was run. The files were created; finish "engkit init" in the destination (see the messages above).');
        return 1;
      }
    }

    if (manifest.commands.length === 0) return 0;
    out(`\nThe template wants to run, in ${visible(target)}:`);
    out(describeCommands(manifest.commands, files));
    if (!run) {
      out("Not run (--no-run).");
      return 0;
    }
    // running code of a template always needs a person: no flag skips this question
    if (!isTTY) {
      out("Not run: confirming needs a terminal.");
      return 0;
    }
    if (!(await asker().confirm({ message: "Run these commands?", initialValue: false }))) {
      out("Not run.");
      return 0;
    }
    const execute = deps.runCommand ?? runCommand;
    for (const command of manifest.commands) {
      out(`$ ${commandLine(command)}`);
      const result = execute(command, target);
      if (!result.ok) {
        err(`error: ${commandLine(command)} failed (${visible(result.reason ?? "unknown")}). The following commands were not run.`);
        return 1;
      }
    }
    return 0;
  } catch (e) {
    if (e instanceof PromptCancelled) {
      err("Cancelled.");
      return 130;
    }
    if (e instanceof ScaffoldError) {
      err(`error: ${e.message}`);
      return 2;
    }
    throw e;
  }
}

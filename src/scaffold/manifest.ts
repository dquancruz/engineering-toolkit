import { lstatSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import { parseExtras, parseProfiles, AGENT_CHOICES, type Profile } from "../commands/init.js";
import type { AgentChoice } from "../agent/install.js";
import type { RebuildExtra } from "../commands/rebuild.js";
import { isRecord, visible } from "../text.js";
import { UsageError } from "../errors.js";

export const MANIFEST = "engkit-template.yaml";
export const FILES_DIR = "files";
/** Values that engkit fills in; a template cannot declare them. */
export const BUILTINS = ["dest", "date", "owner"] as const;

/** A problem of the template or of the arguments (exit code 2). */
export class ScaffoldError extends UsageError {}

export interface Variable {
  name: string;
  description?: string;
  default?: string;
  /** Regular expression the value must match completely. */
  pattern?: string;
}

export interface Manifest {
  description?: string;
  variables: Variable[];
  init?: { profiles: Profile[]; agent?: AgentChoice; extras?: RebuildExtra[] };
  /** Each command is a program and its arguments; there is no shell. */
  commands: string[][];
}

const TEMPLATE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

function onlyKeys(value: Record<string, unknown>, valid: string[], where: string): void {
  const unknown = Object.keys(value).filter((k) => !valid.includes(k));
  if (unknown.length > 0) throw new ScaffoldError(`${where}: unknown key(s) ${visible(unknown.join(", "))}. Valid keys: ${valid.join(", ")}.`);
}

function parseManifest(data: unknown): Manifest {
  const fail = (message: string): never => {
    throw new ScaffoldError(`${MANIFEST}: ${message}`);
  };
  if (data === null || data === undefined) return { variables: [], commands: [] };
  if (!isRecord(data)) return fail("must contain an object.");
  onlyKeys(data, ["description", "variables", "init", "commands"], MANIFEST);
  const { description, variables = {}, init, commands = [] } = data;
  if (description !== undefined && typeof description !== "string") fail('"description" must be text.');

  if (!isRecord(variables)) return fail('"variables" must be an object.');
  const parsed = Object.entries(variables).map(([name, raw]): Variable => {
    if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(name)) fail(`variable "${visible(name)}": use letters, numbers and "_".`);
    if ((BUILTINS as readonly string[]).includes(name)) fail(`variable "${name}" is filled in by engkit; remove it.`);
    const v = raw === null ? {} : raw;
    if (!isRecord(v)) return fail(`variable "${name}" must be an object.`);
    onlyKeys(v, ["description", "default", "pattern"], `${MANIFEST}: variable "${name}"`);
    for (const key of ["description", "default", "pattern"]) {
      if (v[key] !== undefined && typeof v[key] !== "string") fail(`variable "${name}": "${key}" must be text (quote it).`);
    }
    if (typeof v["pattern"] === "string") {
      try {
        new RegExp(`^(?:${v["pattern"]})$`, "u");
      } catch {
        fail(`variable "${name}": "pattern" is not a valid regular expression.`);
      }
    }
    return { name, ...(v as Omit<Variable, "name">) };
  });

  let plan: Manifest["init"];
  if (init !== undefined) {
    if (!isRecord(init)) return fail('"init" must be an object.');
    onlyKeys(init, ["profiles", "agent", "with"], `${MANIFEST}: "init"`);
    const list = (v: unknown, key: string): string => {
      if (!Array.isArray(v) || !v.every((x) => typeof x === "string")) return fail(`"init.${key}" must be a list.`);
      return v.join(",");
    };
    const agent = init["agent"];
    if (agent !== undefined && !(AGENT_CHOICES as readonly unknown[]).includes(agent)) fail(`"init.agent" must be one of: ${AGENT_CHOICES.join(", ")}.`);
    try {
      const profiles = parseProfiles(list(init["profiles"], "profiles"));
      const extras = init["with"] === undefined ? undefined : parseExtras(list(init["with"], "with"));
      if (extras && !profiles.includes("rebuild")) fail('"init.with" only applies to the "rebuild" profile.');
      plan = { profiles, ...(agent !== undefined ? { agent: agent as AgentChoice } : {}), ...(extras ? { extras } : {}) };
    } catch (e) {
      if (e instanceof ScaffoldError) throw e;
      fail((e as Error).message);
    }
  }

  if (!Array.isArray(commands) || !commands.every((c) => Array.isArray(c) && c.length > 0 && c.every((a) => typeof a === "string") && c[0] !== "")) {
    fail('"commands" must be a list of lists of text, such as [["npm", "install"]].');
  }
  // a value typed by the user must never become part of a command
  if ((commands as string[][]).some((c) => c.some((a) => a.includes("{{")))) fail('"commands" cannot use variables.');

  return {
    ...(typeof description === "string" ? { description } : {}),
    variables: parsed,
    ...(plan ? { init: plan } : {}),
    commands: commands as string[][],
  };
}

export interface Template {
  name: string;
  dir: string;
  manifest: Manifest;
}

export function loadTemplate(templatesDir: string, name: string): Template {
  if (!TEMPLATE_NAME.test(name)) throw new ScaffoldError(`"${visible(name)}" is not a template name (it is a folder inside the templates folder).`);
  const dir = path.join(templatesDir, name);
  let text: string;
  try {
    if (!lstatSync(path.join(dir, MANIFEST)).isFile()) throw new ScaffoldError(`${name}: ${MANIFEST} must be a regular file.`);
    text = readFileSync(path.join(dir, MANIFEST), "utf-8");
  } catch (e) {
    if (e instanceof ScaffoldError) throw e;
    throw new ScaffoldError(`there is no template "${name}" in ${visible(templatesDir)} (it needs ${MANIFEST}).`);
  }
  let data: unknown;
  try {
    data = parseYaml(text);
  } catch (e) {
    throw new ScaffoldError(`${MANIFEST} is not valid YAML: ${visible((e as Error).message.split("\n")[0]!)}`);
  }
  return { name, dir, manifest: parseManifest(data) };
}

/** The templates of a folder, with their description or why they cannot be used. */
export function listTemplates(templatesDir: string): { name: string; description: string }[] {
  let names: string[];
  try {
    names = readdirSync(templatesDir).sort();
  } catch {
    return [];
  }
  return names.flatMap((name) => {
    try {
      lstatSync(path.join(templatesDir, name, MANIFEST));
    } catch {
      return [];
    }
    try {
      return [{ name, description: loadTemplate(templatesDir, name).manifest.description ?? "" }];
    } catch (e) {
      return [{ name, description: `invalid: ${(e as Error).message}` }];
    }
  });
}

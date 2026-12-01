import fs from "node:fs";
import path from "node:path";
import { visible } from "../text.js";
import { FILES_DIR, ScaffoldError } from "./manifest.js";

const MAX_FILES = 5000;

export interface PlannedFile {
  /** Relative to the destination, with "/". */
  path: string;
  content: Buffer;
  executable: boolean;
}

const PLACEHOLDER = /\{\{\s*engkit\.([A-Za-z0-9_]*)\s*\}\}/g;

/** Replaces `{{engkit.name}}`. Other braces are left alone; an unknown name is an error. */
export function substitute(text: string, values: Map<string, string>, where: string): string {
  return text.replace(PLACEHOLDER, (_all, name: string) => {
    const value = values.get(name);
    if (value === undefined) throw new ScaffoldError(`${visible(where)}: unknown variable "{{engkit.${name}}}".`);
    return value;
  });
}

/** One segment of a file name, after its variables. It can never leave its folder. */
function segment(raw: string, values: Map<string, string>, where: string): string {
  const name = substitute(raw, values, where);
  // trailing dots and spaces are dropped by Windows, which would turn ".. " into ".."
  if (name === "" || /[/\\:]|[\p{Cc}\p{Cf}]|[. ]$/u.test(name)) {
    throw new ScaffoldError(`${visible(where)}: "${visible(name)}" cannot be used as a file name.`);
  }
  if (/^(\.git|git~\d+)$/i.test(name)) throw new ScaffoldError(`${visible(where)}: a template cannot write inside ".git".`);
  return name;
}

/** Text files get their variables replaced; anything with a NUL byte or that is not UTF-8 is copied as it is. */
function render(content: Buffer, values: Map<string, string>, where: string): Buffer {
  if (content.includes(0)) return content;
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(content);
  } catch {
    return content;
  }
  return Buffer.from(substitute(text, values, where), "utf-8");
}

/** Everything the template would write, read and rendered before anything is written. */
export function planFiles(templateDir: string, values: Map<string, string>): PlannedFile[] {
  const root = path.join(templateDir, FILES_DIR);
  const out: PlannedFile[] = [];
  const stat = fs.lstatSync(root, { throwIfNoEntry: false });
  if (!stat) return out;
  if (!stat.isDirectory()) throw new ScaffoldError(`"${FILES_DIR}" of the template must be a folder.`);

  const walk = (dir: string, target: string[], source: string[]) => {
    for (const name of fs.readdirSync(dir).sort()) {
      const full = path.join(dir, name);
      const where = [FILES_DIR, ...source, name].join("/");
      const info = fs.lstatSync(full);
      if (info.isSymbolicLink()) throw new ScaffoldError(`${visible(where)}: symbolic links are not allowed in a template.`);
      const next = [...target, segment(name, values, where)];
      if (info.isDirectory()) walk(full, next, [...source, name]);
      else if (info.isFile()) {
        if (out.length >= MAX_FILES) throw new ScaffoldError(`the template has more than ${MAX_FILES} files.`);
        out.push({ path: next.join("/"), content: render(fs.readFileSync(full), values, where), executable: (info.mode & 0o111) !== 0 });
      } else throw new ScaffoldError(`${visible(where)}: only files and folders are allowed.`);
    }
  };
  walk(root, [], []);

  // two names that differ only in case are one file on Windows and macOS
  const seen = new Set<string>();
  for (const file of out) {
    const key = file.path.toLowerCase();
    if (seen.has(key)) throw new ScaffoldError(`two files of the template would be written as "${file.path}".`);
    seen.add(key);
  }
  for (const key of seen) {
    const parts = key.split("/");
    for (let i = 1; i < parts.length; i++) {
      if (seen.has(parts.slice(0, i).join("/"))) throw new ScaffoldError(`"${parts.slice(0, i).join("/")}" would be both a file and a folder.`);
    }
  }
  return out;
}

/** What is already in the way. Existing folders are fine; existing files, and links to follow, are not. */
export function conflicts(destination: string, files: PlannedFile[]): string[] {
  const root = fs.statSync(destination, { throwIfNoEntry: false });
  if (root && !root.isDirectory()) return [`${destination} exists and is not a folder`];
  const found = new Set<string>();
  for (const file of files) {
    const parts = file.path.split("/");
    for (let i = 1; i <= parts.length; i++) {
      const relative = parts.slice(0, i).join("/");
      const info = fs.lstatSync(path.join(destination, relative), { throwIfNoEntry: false });
      if (!info) break;
      if (i === parts.length) found.add(`${relative} already exists`);
      else if (!info.isDirectory()) {
        found.add(`${relative} exists and is not a folder`);
        break;
      }
    }
  }
  return [...found];
}

/** Writes every file, or none: if one fails, what this call created is removed. Nothing is ever overwritten. */
export function writeFiles(destination: string, files: PlannedFile[]): void {
  const created: { path: string; folder: boolean }[] = [];
  const folder = (dir: string) => {
    if (fs.existsSync(dir)) return;
    folder(path.dirname(dir));
    fs.mkdirSync(dir);
    created.push({ path: dir, folder: true });
  };
  try {
    folder(destination);
    for (const file of files) {
      const target = path.join(destination, file.path);
      folder(path.dirname(target));
      // "wx" fails if the file appeared since the check
      const handle = fs.openSync(target, "wx", file.executable ? 0o777 : 0o666);
      created.push({ path: target, folder: false });
      try {
        fs.writeFileSync(handle, file.content);
      } finally {
        fs.closeSync(handle);
      }
    }
  } catch (e) {
    for (const item of created.reverse()) {
      try {
        if (item.folder) fs.rmdirSync(item.path);
        else fs.rmSync(item.path);
      } catch {
        // the original error is the one to report
      }
    }
    throw new ScaffoldError(`nothing was created: ${(e as Error).message}`);
  }
}

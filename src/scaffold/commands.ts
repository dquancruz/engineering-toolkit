import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { isRecord, visible } from "../text.js";
import type { PlannedFile } from "./files.js";

const quote = (arg: string) => (/^[\w@%+=:,./-]+$/.test(arg) ? arg : JSON.stringify(arg));
export const commandLine = (command: string[]) => visible(command.map(quote).join(" "));

/** Files that run code later, by themselves or through a tool that reads them. */
export function runsCode(file: PlannedFile): boolean {
  return (
    file.executable ||
    /(^|\/)(package\.json|makefile|\.npmrc|\.envrc)$|\.(sh|bash|ps1|bat|cmd)$|(^|\/)(\.claude|\.githooks|\.husky|\.vscode|\.devcontainer)\/|^\.github\/workflows\//i.test(file.path)
  );
}

function block(title: string, text: string): string {
  const lines = text.replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n");
  return [`    --- ${visible(title)} ---`, ...lines.map((l) => `    | ${visible(l.replaceAll("\t", "    "))}`)].join("\n");
}

/**
 * What the commands would run, as far as it can be known: the template files they name, and the "scripts" of
 * `package.json` for a package manager.
 */
export function describeCommands(commands: string[][], files: PlannedFile[]): string {
  const byPath = new Map(files.map((f) => [f.path, f]));
  const shown = new Set<string>();
  const out: string[] = [];
  for (const command of commands) {
    out.push(`  $ ${commandLine(command)}`);
    for (const arg of command) {
      const name = path.posix.normalize(arg.replaceAll("\\", "/").replace(/^--[\w-]+=/, ""));
      const file = byPath.get(name);
      if (!file || shown.has(name)) continue;
      shown.add(name);
      out.push(file.content.includes(0) ? `    ${visible(name)} is a binary file of the template: it cannot be shown` : block(name, file.content.toString("utf-8")));
    }
    const program = command[0]!;
    if (/^(npm|npx|pnpm|yarn|bun)$/.test(program)) {
      // every package.json of the template: a command may run the one of a subfolder
      for (const file of files.filter((f) => /(^|\/)package\.json$/.test(f.path))) {
        if (shown.has(file.path)) continue;
        shown.add(file.path);
        let scripts: unknown;
        try {
          const data: unknown = JSON.parse(file.content.toString("utf-8"));
          scripts = isRecord(data) ? data["scripts"] : undefined;
        } catch {
          out.push(block(`${file.path} (not valid JSON)`, file.content.toString("utf-8")));
          continue;
        }
        if (scripts !== undefined) out.push(block(`"scripts" of ${file.path}`, JSON.stringify(scripts, null, 2)));
      }
      out.push("    note: a package manager can also run the scripts of the packages it installs, which are not shown.");
    }
    if (program === "make") {
      for (const file of files.filter((f) => /(^|\/)(gnu)?makefile$|\.mk$/i.test(f.path))) {
        if (shown.has(file.path)) continue;
        shown.add(file.path);
        out.push(block(file.path, file.content.toString("utf-8")));
      }
    }
  }
  return out.join("\n");
}

/**
 * How to start a program without a shell. On Windows a bare name is looked up in PATH only (never in the new
 * project, which is the working folder), and npm and npx, which are scripts there, are run with Node.
 */
export function resolveCommand(command: string[], env: NodeJS.ProcessEnv = process.env, platform = process.platform): { file: string; args: string[] } {
  const [name, ...args] = command as [string, ...string[]];
  if (platform !== "win32" || /[/\\]/.test(name)) return { file: name, args };
  if (/^(npm|npx)$/i.test(name)) {
    const cli = path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", `${name.toLowerCase()}-cli.js`);
    if (fs.existsSync(cli)) return { file: process.execPath, args: [cli, ...args] };
  }
  const folders = (env["PATH"] ?? env["Path"] ?? "").split(";").filter((d) => path.win32.isAbsolute(d));
  for (const folder of folders) {
    for (const extension of path.extname(name) ? [""] : [".exe", ".com"]) {
      const file = path.join(folder, name + extension);
      if (fs.existsSync(file)) return { file, args };
    }
  }
  throw new Error(`"${name}" was not found as a program in PATH (.cmd and .bat files cannot be run without a shell)`);
}

export type CommandRunner = (command: string[], cwd: string) => { ok: boolean; reason?: string };

export const runCommand: CommandRunner = (command, cwd) => {
  try {
    const { file, args } = resolveCommand(command);
    const r = spawnSync(file, args, { cwd, stdio: "inherit", shell: false });
    if (r.error) return { ok: false, reason: (r.error as NodeJS.ErrnoException).code ?? r.error.message };
    return r.status === 0 ? { ok: true } : { ok: false, reason: r.signal ?? `exit code ${r.status}` };
  } catch (e) {
    return { ok: false, reason: (e as Error).message };
  }
};

import fs from "node:fs";
import path from "node:path";
import { vi } from "vitest";
import { runInitProfiles, type InitProfilesOptions } from "../../src/commands/init.js";
import { runSync, type SyncOptions } from "../../src/commands/sync.js";
import type { Target } from "../../src/config.js";
import type { Lang } from "../../src/i18n/index.js";
import { git } from "../git-helpers.js";
import { tmpDir } from "../helpers.js";

export const read = (dir: string, file: string) => fs.readFileSync(path.join(dir, file), "utf-8");
export const exists = (dir: string, file: string) => fs.existsSync(path.join(dir, file));
export function write(dir: string, file: string, text: string): void {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), text, "utf-8");
}

export async function init(dir: string, targets: Target[] | undefined, options: InitProfilesOptions = {}, lang: Lang = "en") {
  const lines: string[] = [];
  const spy = vi.spyOn(console, "log").mockImplementation((l: unknown) => void lines.push(String(l)));
  try {
    const code = await runInitProfiles(lang, {
      cwd: dir,
      profiles: ["base", "agent"],
      yes: true,
      owner: "Ana",
      today: "2026-12-02",
      interactive: false,
      ...(targets ? { targets } : {}),
      ...options,
    });
    return { code, out: lines.join("\n") };
  } finally {
    spy.mockRestore();
  }
}

export async function sync(dir: string, options: SyncOptions = {}) {
  const lines: string[] = [];
  const code = await runSync("en", { cwd: dir, interactive: false, out: (l) => lines.push(l), ...options });
  return { code, out: lines.join("\n") };
}

export async function project(targets?: Target[], lang: Lang = "en"): Promise<string> {
  const dir = tmpDir();
  git(dir, ["init", "-q"]);
  git(dir, ["symbolic-ref", "HEAD", "refs/heads/feature/x"]);
  await init(dir, targets, {}, lang);
  return dir;
}

export const RULE = '---\ndescription: API rules\npaths:\n  - "src/api/**/*.ts"\n  - "src/http/*.ts"\n---\nValidate every input.\n';
export const SKILL = "---\nname: deploy\ndescription: How to deploy this project.\n---\n# Deploy\n\nRun the script.\n";

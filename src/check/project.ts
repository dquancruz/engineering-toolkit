import fs from "node:fs";
import path from "node:path";
import { docPath, isWithout, layoutOf, loadConfig, specsDir, type EngkitConfig, type Layout } from "../config.js";
import { historicalPendingIds, itemFiles } from "../docs/pending-store.js";
import { gitState, type GitState } from "./git.js";
import { parseFrontmatter, type ParsedDoc } from "../docs/frontmatter.js";
import type { DocKey, DocPaths } from "../docs/files.js";
import { DOC_KEYS } from "../docs/files.js";
import { loadLegacy, type Legacy } from "../legacy/load.js";
import { loadRebuild, type Rebuild } from "../rebuild/load.js";
import { loadSources, type SourcesRegister } from "../sources/register.js";
import { UsageError } from "../errors.js";

export class CheckSetupError extends UsageError {}

/** Documents with a visible date ("status documents"), besides the ADRs. */
export const STATUS_DOC_KEYS = ["claude", "agents", "glossary", "pending", "design"] as const;

export interface Doc {
  key: DocKey | "adr" | "sources" | "requirements" | "rebuild-plan" | "strangler" | "pending-item" | "log-entry" | "spec";
  /** Project-relative path with "/" separators. */
  file: string;
  text: string;
  fm: ParsedDoc | null;
}

export interface AdrDoc extends Doc {
  number: number;
}

export interface Project {
  cwd: string;
  paths: DocPaths;
  /** Existing documents among: claude, agents, glossary, pending, design, log (and those of the optional profiles). */
  docs: Doc[];
  /** ADRs with number >= 1, sorted by number. */
  adrs: AdrDoc[];
  /** Whether the ADR template (number 0) exists. */
  hasAdrTemplate: boolean;
  /** Managed files that are configured but missing on disk. */
  missing: string[];
  /** The legacy profile, when `.engkit.json` has a "legacy" section. */
  legacy: Legacy | null;
  /** The sources register shared by the legacy and requirements profiles, when configured and present. */
  sources: SourcesRegister | null;
  /** The rebuild profile, when `.engkit.json` has a "rebuild" section. */
  rebuild: Rebuild | null;
  config: EngkitConfig;
  pendingLayout: Layout;
  logLayout: Layout;
  /** Folder layout: one document per pending item (empty with the single file). */
  pendingItems: Doc[];
  /** Folder layout: one document per log entry (empty with the single file). */
  logEntries: Doc[];
  /** Temporary specs in the specs folder. */
  specs: Doc[];
  /** Agent rules files the project had before engkit (no frontmatter, no engkit marker): not checked. */
  external: string[];
  git: GitState;
  /** IDs of pending items that existed in git history, closed ones included (empty without git). Computed once. */
  closedPendingIds: () => Set<string>;
}

function readFolder(cwd: string, dir: string, key: Doc["key"]): Doc[] {
  return itemFiles(cwd, dir).map((file) => {
    const text = fs.readFileSync(path.join(cwd, file), "utf-8");
    return { key, file, text, fm: parseFrontmatter(text) };
  });
}

const isDir = (cwd: string, dir: string) => fs.existsSync(path.join(cwd, dir)) && fs.statSync(path.join(cwd, dir)).isDirectory();

function read(cwd: string, file: string): Doc["text"] | null {
  const abs = path.join(cwd, file);
  return fs.existsSync(abs) && fs.statSync(abs).isFile() ? fs.readFileSync(abs, "utf-8") : null;
}

/** Loads `.engkit.json` and every managed document. Throws CheckSetupError when the project is not initialized. */
export function loadProject(cwd: string): Project {
  let config;
  try {
    config = loadConfig(cwd);
  } catch (e) {
    throw new CheckSetupError(e instanceof Error ? e.message : String(e));
  }
  const paths = {} as DocPaths;
  for (const key of DOC_KEYS) {
    try {
      paths[key] = docPath(config, key);
    } catch (e) {
      throw new CheckSetupError(e instanceof Error ? e.message : String(e));
    }
  }

  const missing: string[] = [];
  const docs: Doc[] = [];
  const pendingLayout = layoutOf(config, "pending");
  const logLayout = layoutOf(config, "log");
  const pendingItems: Doc[] = [];
  const logEntries: Doc[] = [];
  for (const [key, layout, into] of [["pending", pendingLayout, pendingItems], ["log", logLayout, logEntries]] as const) {
    if (layout !== "dir") continue;
    if (isDir(cwd, paths[key])) into.push(...readFolder(cwd, paths[key], key === "pending" ? "pending-item" : "log-entry"));
    else missing.push(paths[key]);
  }
  const external: string[] = [];
  for (const key of [...STATUS_DOC_KEYS, "log"] as const) {
    if ((key === "pending" && pendingLayout === "dir") || (key === "log" && logLayout === "dir")) continue;
    if (isWithout(config, key)) continue;
    const text = read(cwd, paths[key]);
    if (text === null) {
      missing.push(paths[key]);
      continue;
    }
    const fm = parseFrontmatter(text);
    // agent rules the project already had (no frontmatter, no engkit marker) are its own: engkit leaves them alone
    if ((key === "claude" || key === "agents") && fm === null && !text.includes("engkit:")) {
      external.push(paths[key]);
      continue;
    }
    docs.push({ key, file: paths[key], text, fm });
  }
  if (read(cwd, paths.decisions) === null) missing.push(paths.decisions);

  const adrDirAbs = path.join(cwd, paths.adrDir);
  if (!fs.existsSync(adrDirAbs)) missing.push(paths.adrDir);

  const adrs: AdrDoc[] = [];
  let hasAdrTemplate = false;
  if (fs.existsSync(adrDirAbs)) {
    for (const name of fs.readdirSync(adrDirAbs).sort()) {
      const m = /^(\d{4})-.+\.md$/.exec(name);
      if (!m) continue;
      const file = path.posix.join(paths.adrDir, name);
      if (Number(m[1]) === 0 || file === paths.adrTemplate) {
        hasAdrTemplate = true;
        continue;
      }
      const text = fs.readFileSync(path.join(cwd, file), "utf-8");
      adrs.push({ key: "adr", file, text, fm: parseFrontmatter(text), number: Number(m[1]) });
    }
  }
  if (read(cwd, paths.adrTemplate) !== null) hasAdrTemplate = true;
  else if (!hasAdrTemplate) missing.push(paths.adrTemplate);

  const legacy = config.legacy ? loadLegacy(cwd, config.legacy) : null;
  const sources = config.sources ? loadSources(cwd, config.sources.doc) : null;
  if (config.sources && !sources) missing.push(config.sources.doc);
  // the sources register is a status document: it gets the same owner and date rules
  if (sources) docs.push({ key: "sources", file: sources.file, text: sources.text, fm: sources.fm });

  const rebuild = config.rebuild ? loadRebuild(cwd, config.rebuild) : null;
  // the requirements, the rebuild plan and the strangler plan are status documents too
  const extra = [
    ["requirements", config.requirements?.doc],
    ["rebuild-plan", config.rebuild?.plan],
    ["strangler", config.rebuild?.strangler],
  ] as const;
  for (const [key, file] of extra) {
    if (file === undefined) continue;
    const text = read(cwd, file);
    if (text === null) missing.push(file);
    else docs.push({ key, file, text, fm: parseFrontmatter(text) });
  }

  const specsFolder = specsDir(config);
  const specs = isDir(cwd, specsFolder) ? readFolder(cwd, specsFolder, "spec") : [];

  let closed: Set<string> | null = null;
  const closedPendingIds = () => (closed ??= historicalPendingIds(cwd, config) ?? new Set());

  return {
    cwd, paths, docs, adrs, hasAdrTemplate, missing, legacy, sources, rebuild,
    config, pendingLayout, logLayout, pendingItems, logEntries, specs, external, git: gitState(cwd), closedPendingIds,
  };
}

export const str = (v: unknown): string | null => {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s === "" ? null : s;
};

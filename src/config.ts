import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DOC_KEYS, type DocKey } from "./docs/files.js";
import { isLang, DEFAULT_LANG, type Lang } from "./i18n/index.js";
import { UsageError } from "./errors.js";

export const CONFIG_FILE = ".engkit.json";

export interface EngkitConfig {
  lang?: Lang;
  /** Project-relative path of each managed document, written by `engkit init`. */
  paths?: Partial<Record<DocKey, string>>;
  /** Folder for `engkit prompt --save` (default: `prompts`). */
  promptsDir?: string;
  /** Branches the agent guard protects from commits and pushes; `*` is a wildcard (default: main, master). */
  protectedBranches?: string[];
  /** Settings of `engkit branch`; missing keys take the defaults. */
  branch?: Partial<BranchConfig>;
  /** Paths of the legacy profile; its presence turns on the legacy rules of `engkit check`. */
  legacy?: LegacyPaths;
  /** Where the code cited as evidence lives, by name. `self` (the project) is always defined. */
  evidenceRoots?: Record<string, EvidenceRootConfig>;
  /**
   * The sources register (F-xx), shared by the legacy and requirements profiles. Projects created with 0.6.0
   * have it as `legacy.sources`; both places are read.
   */
  sources?: { doc: string };
  /** The requirements profile: non-functional requirements and fixed constraints. */
  requirements?: { doc: string };
  /** The rebuild profile; it needs "requirements" and "legacy". */
  rebuild?: RebuildPaths;
  /** `engkit ai`: off unless `enabled` is true. */
  ai?: AiConfig;
  /** The agent tools engkit writes files for (default: claude). */
  targets?: Target[];
  /** `engkit scaffold`: where its templates are; relative to the project, absolute or starting with "~". */
  scaffold?: { templatesDir: string };
  /** One file per pending item or log entry ("dir") instead of a single file ("file", the default). */
  layout?: LayoutConfig;
  /** Temporary specs (`engkit new spec`). */
  specs?: SpecsConfig;
  /** Base documents this project does without (it keeps that information elsewhere). */
  without?: OptionalDoc[];
  /** Reviewed violations of the git rules of `check`, each bound to the commit that made the change. */
  exceptions?: CheckException[];
}

/** The rules of `check` that read git history: the only ones an exception can cover. */
export const EXCEPTION_RULES = ["adr-immutable", "log-append-only", "adr-deleted", "rule-deleted"] as const;
export type ExceptionRule = (typeof EXCEPTION_RULES)[number];

export interface CheckException {
  rule: ExceptionRule;
  /** Project-relative path of the file the finding is about. */
  file: string;
  /** Id of the commit that made the change, 7 to 40 lowercase hex characters. */
  commit: string;
  /** Why the change is accepted; shown every time `check` runs. */
  reason: string;
}

const EXCEPTION_KEYS = ["rule", "file", "commit", "reason"];

function validateExceptions(value: unknown): CheckException[] {
  const fail = (message: string): never => {
    throw new UsageError(`Invalid ${CONFIG_FILE}: ${message}`);
  };
  if (!Array.isArray(value)) fail('"exceptions" must be a list');
  return (value as unknown[]).map((item, i) => {
    const at = `"exceptions[${i}]"`;
    if (typeof item !== "object" || item === null || Array.isArray(item)) fail(`${at} must be an object`);
    const raw = item as Record<string, unknown>;
    const unknown = Object.keys(raw).filter((k) => !EXCEPTION_KEYS.includes(k));
    if (unknown.length > 0) fail(`unknown key(s) in ${at}: ${unknown.join(", ")}. Valid keys: ${EXCEPTION_KEYS.join(", ")}`);
    if (!(EXCEPTION_RULES as readonly unknown[]).includes(raw["rule"])) fail(`${at}.rule must be one of: ${EXCEPTION_RULES.join(", ")}`);
    const commit = raw["commit"];
    if (typeof commit !== "string" || !/^[0-9a-f]{7,40}$/.test(commit)) fail(`${at}.commit must be a commit id (7 to 40 lowercase hex characters)`);
    const reason = raw["reason"];
    if (typeof reason !== "string" || reason.trim() === "") fail(`${at}.reason must say why the change is accepted`);
    return {
      rule: raw["rule"] as ExceptionRule,
      file: validatePath("file", raw["file"], `exceptions[${i}].`),
      commit: commit as string,
      reason: (reason as string).trim(),
    };
  });
}

/** Base documents a project can do without: `init` does not create them and `check` does not expect them. */
export const OPTIONAL_DOCS = ["glossary", "design"] as const;
export type OptionalDoc = (typeof OPTIONAL_DOCS)[number];

export const isWithout = (config: EngkitConfig, doc: string): boolean => (config.without ?? []).includes(doc as OptionalDoc);

/** Parses `--without design,glossary`. */
export function parseWithout(value: string): OptionalDoc[] {
  const docs = value.split(",").map((d) => d.trim()).filter((d) => d !== "");
  const bad = docs.find((d) => !(OPTIONAL_DOCS as readonly string[]).includes(d));
  if (bad !== undefined || docs.length === 0) {
    throw new UsageError(`Invalid --without "${bad ?? value}". Use: ${OPTIONAL_DOCS.join(", ")} (comma separated).`);
  }
  return [...new Set(docs)] as OptionalDoc[];
}

export const LAYOUTS = ["file", "dir"] as const;
export type Layout = (typeof LAYOUTS)[number];
export const LAYOUT_DOCS = ["pending", "log"] as const;
export type LayoutDoc = (typeof LAYOUT_DOCS)[number];

export type LayoutConfig = Partial<Record<LayoutDoc, Layout>> & {
  /** The single files used before `engkit layout migrate`, whose history still holds closed pending items. */
  previous?: Partial<Record<LayoutDoc, string>>;
};

/** Whether `paths.pending` / `paths.log` is a single file or a folder with one file per item. */
export function layoutOf(config: EngkitConfig, doc: LayoutDoc): Layout {
  return config.layout?.[doc] ?? "file";
}

export interface SpecsConfig {
  /** Folder of the specs (default: docs/specs). */
  dir?: string;
  /** Days after which `check` warns about a spec (default: 30). */
  staleDays?: number;
}

export const DEFAULT_SPECS_DIR = "docs/specs";
export const DEFAULT_SPEC_STALE_DAYS = 30;
export const specsDir = (config: EngkitConfig): string => config.specs?.dir ?? DEFAULT_SPECS_DIR;
export const specStaleDays = (config: EngkitConfig): number => config.specs?.staleDays ?? DEFAULT_SPEC_STALE_DAYS;

function validateLayout(value: unknown): LayoutConfig {
  const fail = (message: string): never => {
    throw new UsageError(`Invalid ${CONFIG_FILE}: ${message}`);
  };
  if (typeof value !== "object" || value === null || Array.isArray(value)) fail('"layout" must be an object');
  const raw = value as Record<string, unknown>;
  const unknown = Object.keys(raw).filter((k) => k !== "previous" && !(LAYOUT_DOCS as readonly string[]).includes(k));
  if (unknown.length > 0) fail(`unknown key(s) in "layout": ${unknown.join(", ")}. Valid keys: ${LAYOUT_DOCS.join(", ")}, previous`);
  const out: LayoutConfig = {};
  const previous = raw["previous"];
  if (previous !== undefined) {
    if (typeof previous !== "object" || previous === null || Array.isArray(previous)) fail('"layout.previous" must be an object');
    const prev = previous as Record<string, unknown>;
    const bad = Object.keys(prev).filter((k) => !(LAYOUT_DOCS as readonly string[]).includes(k));
    if (bad.length > 0) fail(`unknown key(s) in "layout.previous": ${bad.join(", ")}. Valid keys: ${LAYOUT_DOCS.join(", ")}`);
    out.previous = {};
    for (const doc of LAYOUT_DOCS) if (prev[doc] !== undefined) out.previous[doc] = validatePath(doc, prev[doc], "layout.previous.");
  }
  for (const doc of LAYOUT_DOCS) {
    const v = raw[doc];
    if (v === undefined) continue;
    if (!(LAYOUTS as readonly unknown[]).includes(v)) fail(`"layout.${doc}" must be one of: ${LAYOUTS.join(", ")}`);
    out[doc] = v as Layout;
  }
  return out;
}

function validateSpecs(value: unknown): SpecsConfig {
  const fail = (message: string): never => {
    throw new UsageError(`Invalid ${CONFIG_FILE}: ${message}`);
  };
  if (typeof value !== "object" || value === null || Array.isArray(value)) fail('"specs" must be an object');
  const raw = value as Record<string, unknown>;
  const unknown = Object.keys(raw).filter((k) => k !== "dir" && k !== "staleDays");
  if (unknown.length > 0) fail(`unknown key(s) in "specs": ${unknown.join(", ")}. Valid keys: dir, staleDays`);
  const out: SpecsConfig = {};
  if (raw["dir"] !== undefined) out.dir = validatePath("dir", raw["dir"], "specs.");
  if (raw["staleDays"] !== undefined) {
    const days = raw["staleDays"];
    if (!Number.isInteger(days) || (days as number) < 1) fail('"specs.staleDays" must be a positive whole number');
    out.staleDays = days as number;
  }
  return out;
}

export const TARGETS = ["claude", "cursor", "codex"] as const;
export type Target = (typeof TARGETS)[number];

export const AI_PROVIDERS = ["anthropic", "codex"] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];

/** The targets of the project, in a fixed order; without the setting, Claude Code only (as before 0.13.0). */
export function targetsOf(config: EngkitConfig): Target[] {
  return config.targets ?? ["claude"];
}

function validateTargets(value: unknown): Target[] {
  if (!Array.isArray(value) || value.length === 0 || !value.every((t) => (TARGETS as readonly unknown[]).includes(t))) {
    throw new UsageError(`Invalid ${CONFIG_FILE}: "targets" must be a non-empty list of: ${TARGETS.join(", ")}`);
  }
  return TARGETS.filter((t) => value.includes(t));
}

export const AI_LANGUAGES = ["auto", "es", "en"] as const;
export type AiLanguage = (typeof AI_LANGUAGES)[number];

export interface AiConfig {
  enabled: boolean;
  /** Who writes the text (default: anthropic). */
  provider?: AiProvider;
  model?: string;
  /** Language of the generated text; "auto" follows the repository's commits. */
  language?: AiLanguage;
  /** Most characters that may be sent in one request. */
  maxDiffChars?: number;
  /** `max_tokens` of the request, for every `engkit ai` command. */
  maxOutputTokens?: number;
  /** Base branch of `engkit ai pr`. */
  baseBranch?: string;
}

/** Above this the SDK refuses a non-streaming request. */
export const MAX_OUTPUT_TOKENS_LIMIT = 16_000;
const AI_KEYS = ["enabled", "provider", "model", "language", "maxDiffChars", "maxOutputTokens", "baseBranch"];

export interface RebuildPaths {
  plan: string;
  slicesDir: string;
  testplan: string;
  /** Only with `--with strangler`. */
  strangler?: string;
  /** Only with `--with data`. */
  dataDir?: string;
}

export const LEGACY_KEYS = ["rulesDir", "testsDir", "defectsDir", "rulesIndex"] as const;
export type LegacyPaths = Record<(typeof LEGACY_KEYS)[number], string>;

export interface EvidenceRootConfig {
  /** Relative to the project or absolute; it may be outside the project. */
  path: string;
  /** Where to get it (informative). */
  repo?: string;
}

export const LOCAL_CONFIG_FILE = ".engkit.local.json";
export const SELF_ROOT = "self";
/** At least two characters, so a root name is never read as a Windows drive letter. */
export const ROOT_NAME = /^[A-Za-z0-9_-]{2,}$/;

export interface BranchConfig {
  /** Prefixes allowed in branch names. */
  types: string[];
  defaultType: string;
  /** Regular expression a ticket ID must match completely. */
  ticketPattern: string;
  requireTicket: boolean;
}

export const DEFAULT_BRANCH_CONFIG: BranchConfig = {
  types: ["feature", "fix", "chore", "docs", "refactor", "test"],
  defaultType: "feature",
  ticketPattern: "[A-Z][A-Z0-9]+-\\d+",
  requireTicket: false,
};

export const DEFAULT_PROTECTED_BRANCHES = ["main", "master"];

function readRaw(cwd: string, name: string = CONFIG_FILE): Record<string, unknown> {
  const file = path.join(cwd, name);
  if (!existsSync(file)) return {};

  let data: unknown;
  try {
    data = JSON.parse(readFileSync(file, "utf-8"));
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    throw new UsageError(`Invalid ${name}: ${message}`);
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    throw new UsageError(`Invalid ${name}: expected a JSON object`);
  }
  return data as Record<string, unknown>;
}

export function validatePath(key: string, value: unknown, prefix = "paths."): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new UsageError(`Invalid ${CONFIG_FILE}: "${prefix}${key}" must be a non-empty string`);
  }
  const normalized = path.posix.normalize(value);
  if (path.posix.isAbsolute(normalized) || normalized === ".." || normalized.startsWith("../") || value.includes("\\")) {
    throw new UsageError(
      `Invalid ${CONFIG_FILE}: "${prefix}${key}" must be a relative path inside the project, with "/" separators`
    );
  }
  return normalized;
}

const BRANCH_TYPE = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

function validateBranch(value: unknown): Partial<BranchConfig> {
  const fail = (message: string): never => {
    throw new UsageError(`Invalid ${CONFIG_FILE}: ${message}`);
  };
  if (typeof value !== "object" || value === null || Array.isArray(value)) fail('"branch" must be an object');
  const raw = value as Record<string, unknown>;
  const unknown = Object.keys(raw).filter((k) => !(k in DEFAULT_BRANCH_CONFIG));
  if (unknown.length > 0) fail(`unknown key(s) in "branch": ${unknown.join(", ")}. Valid keys: ${Object.keys(DEFAULT_BRANCH_CONFIG).join(", ")}`);

  const out: Partial<BranchConfig> = {};
  const { types, defaultType, ticketPattern, requireTicket } = raw;
  if (types !== undefined) {
    if (!Array.isArray(types) || types.length === 0 || !types.every((t) => typeof t === "string" && BRANCH_TYPE.test(t))) {
      fail('"branch.types" must be a non-empty list of prefixes made of letters, numbers, "-" or "_"');
    }
    out.types = types as string[];
  }
  const effective = out.types ?? DEFAULT_BRANCH_CONFIG.types;
  if (defaultType !== undefined) {
    if (typeof defaultType !== "string" || !effective.includes(defaultType)) fail(`"branch.defaultType" must be one of: ${effective.join(", ")}`);
    out.defaultType = defaultType as string;
  }
  if (ticketPattern !== undefined) {
    if (typeof ticketPattern !== "string" || ticketPattern === "") fail('"branch.ticketPattern" must be a non-empty regular expression');
    try {
      new RegExp(`^(?:${ticketPattern as string})$`);
    } catch {
      fail('"branch.ticketPattern" is not a valid regular expression');
    }
    out.ticketPattern = ticketPattern as string;
  }
  if (requireTicket !== undefined) {
    if (typeof requireTicket !== "boolean") fail('"branch.requireTicket" must be true or false');
    out.requireTicket = requireTicket as boolean;
  }
  return out;
}

/** The configured branch settings over the defaults. Without "feature" in a custom list, the first type is the default. */
export function branchConfig(config: EngkitConfig): BranchConfig {
  const merged = { ...DEFAULT_BRANCH_CONFIG, ...config.branch };
  if (!merged.types.includes(merged.defaultType)) merged.defaultType = merged.types[0]!;
  return merged;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function validateLegacy(value: unknown): LegacyPaths {
  if (!isObject(value)) throw new UsageError(`Invalid ${CONFIG_FILE}: "legacy" must be an object`);
  return Object.fromEntries(LEGACY_KEYS.map((key) => [key, validatePath(key, value[key], "legacy.")])) as LegacyPaths;
}

function validateRequirements(value: unknown): { doc: string } {
  if (!isObject(value)) throw new UsageError(`Invalid ${CONFIG_FILE}: "requirements" must be an object`);
  return { doc: validatePath("doc", value["doc"], "requirements.") };
}

function validateRebuild(value: unknown): RebuildPaths {
  if (!isObject(value)) throw new UsageError(`Invalid ${CONFIG_FILE}: "rebuild" must be an object`);
  const read = (key: string) => validatePath(key, value[key], "rebuild.");
  return {
    plan: read("plan"),
    slicesDir: read("slicesDir"),
    testplan: read("testplan"),
    ...(value["strangler"] !== undefined ? { strangler: read("strangler") } : {}),
    ...(value["dataDir"] !== undefined ? { dataDir: read("dataDir") } : {}),
  };
}

function validateAi(value: unknown): AiConfig {
  const fail = (message: string): never => {
    throw new UsageError(`Invalid ${CONFIG_FILE}: ${message}`);
  };
  if (!isObject(value)) fail('"ai" must be an object');
  const raw = value as Record<string, unknown>;
  const unknown = Object.keys(raw).filter((k) => !AI_KEYS.includes(k));
  if (unknown.length > 0) fail(`unknown key(s) in "ai": ${unknown.join(", ")}. Valid keys: ${AI_KEYS.join(", ")}`);

  const { enabled, model, language, maxDiffChars, maxOutputTokens, baseBranch } = raw;
  if (typeof enabled !== "boolean") fail('"ai.enabled" must be true or false');
  const out: AiConfig = { enabled: enabled as boolean };
  const { provider } = raw;
  if (provider !== undefined) {
    if (provider === "cursor") fail('the "cursor" provider is not available yet (see ROADMAP.md of engkit)');
    if (!(AI_PROVIDERS as readonly unknown[]).includes(provider)) fail(`"ai.provider" must be one of: ${AI_PROVIDERS.join(", ")}`);
    out.provider = provider as AiProvider;
  }
  if (model !== undefined) {
    if (typeof model !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:@-]*$/.test(model)) fail('"ai.model" must be a model ID');
    out.model = model as string;
  }
  if (language !== undefined) {
    if (!(AI_LANGUAGES as readonly unknown[]).includes(language)) fail(`"ai.language" must be one of: ${AI_LANGUAGES.join(", ")}`);
    out.language = language as AiLanguage;
  }
  if (maxDiffChars !== undefined) {
    if (!Number.isInteger(maxDiffChars) || (maxDiffChars as number) < 1) fail('"ai.maxDiffChars" must be a positive whole number');
    out.maxDiffChars = maxDiffChars as number;
  }
  if (maxOutputTokens !== undefined) {
    if (!Number.isInteger(maxOutputTokens) || (maxOutputTokens as number) < 1 || (maxOutputTokens as number) > MAX_OUTPUT_TOKENS_LIMIT) {
      fail(`"ai.maxOutputTokens" must be a whole number from 1 to ${MAX_OUTPUT_TOKENS_LIMIT}`);
    }
    out.maxOutputTokens = maxOutputTokens as number;
  }
  if (baseBranch !== undefined) {
    if (typeof baseBranch !== "string" || baseBranch === "" || baseBranch.startsWith("-") || /\s/.test(baseBranch)) {
      fail('"ai.baseBranch" must be a branch name');
    }
    out.baseBranch = baseBranch as string;
  }
  return out;
}

function validateScaffold(value: unknown): { templatesDir: string } {
  const dir = isObject(value) && Object.keys(value).every((k) => k === "templatesDir") ? value["templatesDir"] : undefined;
  if (typeof dir !== "string" || dir.trim() === "") {
    throw new UsageError(`Invalid ${CONFIG_FILE}: "scaffold" must be an object with "templatesDir", a folder path`);
  }
  return { templatesDir: dir };
}

/** The path of the sources register from `sources.doc` (shared) or `legacy.sources` (0.6.0). */
function readSources(data: Record<string, unknown>): string | null {
  const shared = data["sources"];
  if (shared !== undefined && !isObject(shared)) throw new UsageError(`Invalid ${CONFIG_FILE}: "sources" must be an object with "doc"`);
  const current = shared === undefined ? null : validatePath("doc", (shared as Record<string, unknown>)["doc"], "sources.");
  const old = isObject(data["legacy"]) ? data["legacy"]["sources"] : undefined;
  const previous = old === undefined ? null : validatePath("sources", old, "legacy.");
  if (current !== null && previous !== null && current !== previous) {
    throw new UsageError(`Invalid ${CONFIG_FILE}: "sources.doc" (${current}) and "legacy.sources" (${previous}) differ; keep "sources.doc"`);
  }
  return current ?? previous;
}

/**
 * Moves `legacy.sources` (0.6.0) to the shared `sources` section. Returns the path moved, or null when there
 * is nothing to move. With `dryRun` nothing is written.
 */
export function migrateSourcesConfig(cwd: string, dryRun = false): string | null {
  const legacy = readRaw(cwd)["legacy"];
  if (!isObject(legacy) || legacy["sources"] === undefined) return null;
  const doc = loadConfig(cwd).sources!.doc; // validates, and fails if the two places differ
  if (!dryRun) {
    updateConfigFile(cwd, (raw) => {
      const { sources: _old, ...rest } = raw["legacy"] as Record<string, unknown>;
      return { ...raw, sources: { ...(raw["sources"] as object | undefined), doc }, legacy: rest };
    });
  }
  return doc;
}

function validateRoots(value: unknown, file: string): Record<string, EvidenceRootConfig> {
  const fail = (message: string): never => {
    throw new UsageError(`Invalid ${file}: ${message}`);
  };
  if (!isObject(value)) fail('"evidenceRoots" must be an object');
  const out: Record<string, EvidenceRootConfig> = {};
  for (const [name, entry] of Object.entries(value as Record<string, unknown>)) {
    if (!ROOT_NAME.test(name) || name === SELF_ROOT) {
      fail(`evidence root "${name}": use at least 2 letters, numbers, "-" or "_" ("${SELF_ROOT}" is reserved)`);
    }
    if (!isObject(entry) || typeof entry["path"] !== "string" || entry["path"].trim() === "") {
      fail(`"evidenceRoots.${name}.path" must be a non-empty string`);
    }
    const { path: rootPath, repo } = entry as Record<string, unknown>;
    if (repo !== undefined && typeof repo !== "string") fail(`"evidenceRoots.${name}.repo" must be text`);
    out[name] = { path: rootPath as string, ...(typeof repo === "string" ? { repo } : {}) };
  }
  return out;
}

/**
 * The evidence roots of the project, with the machine's overrides from `.engkit.local.json` applied.
 * Only roots declared in `.engkit.json` can be overridden.
 */
export function evidenceRoots(cwd: string): Record<string, EvidenceRootConfig> {
  const declared = loadConfig(cwd).evidenceRoots ?? {};
  const raw = readRaw(cwd, LOCAL_CONFIG_FILE)["evidenceRoots"];
  const local = raw === undefined ? {} : validateRoots(raw, LOCAL_CONFIG_FILE);
  for (const name of Object.keys(local)) {
    if (!declared[name]) throw new UsageError(`Invalid ${LOCAL_CONFIG_FILE}: evidence root "${name}" is not declared in ${CONFIG_FILE}`);
  }
  return { ...declared, ...local };
}

/** Reads `.engkit.json` from `cwd`. A missing file yields an empty config. */
export function loadConfig(cwd: string = process.cwd()): EngkitConfig {
  const data = readRaw(cwd);
  const config: EngkitConfig = {};

  const lang = data["lang"];
  if (lang !== undefined) {
    if (!isLang(lang)) {
      throw new UsageError(`Invalid ${CONFIG_FILE}: "lang" must be "es" or "en"`);
    }
    config.lang = lang;
  }

  const paths = data["paths"];
  if (paths !== undefined) {
    if (typeof paths !== "object" || paths === null || Array.isArray(paths)) {
      throw new UsageError(`Invalid ${CONFIG_FILE}: "paths" must be an object`);
    }
    const out: Partial<Record<DocKey, string>> = {};
    for (const key of DOC_KEYS) {
      const value = (paths as Record<string, unknown>)[key];
      if (value !== undefined) out[key] = validatePath(key, value);
    }
    config.paths = out;
  }

  const promptsDir = data["promptsDir"];
  if (promptsDir !== undefined) config.promptsDir = validatePath("promptsDir", promptsDir, "");

  const protectedBranches = data["protectedBranches"];
  if (protectedBranches !== undefined) {
    if (
      !Array.isArray(protectedBranches) ||
      protectedBranches.length === 0 ||
      !protectedBranches.every((b) => typeof b === "string" && b.trim() !== "" && !/\s/.test(b))
    ) {
      throw new UsageError(`Invalid ${CONFIG_FILE}: "protectedBranches" must be a non-empty list of branch names or patterns (e.g. "release/*")`);
    }
    config.protectedBranches = protectedBranches as string[];
  }

  if (data["targets"] !== undefined) config.targets = validateTargets(data["targets"]);
  if (data["branch"] !== undefined) config.branch = validateBranch(data["branch"]);
  if (data["ai"] !== undefined) config.ai = validateAi(data["ai"]);
  if (data["scaffold"] !== undefined) config.scaffold = validateScaffold(data["scaffold"]);
  if (data["layout"] !== undefined) config.layout = validateLayout(data["layout"]);
  if (data["specs"] !== undefined) config.specs = validateSpecs(data["specs"]);
  if (data["without"] !== undefined) {
    const value = data["without"];
    if (!Array.isArray(value) || value.some((d) => !(OPTIONAL_DOCS as readonly unknown[]).includes(d))) {
      throw new UsageError(`Invalid ${CONFIG_FILE}: "without" must be a list of: ${OPTIONAL_DOCS.join(", ")}`);
    }
    config.without = [...new Set(value as OptionalDoc[])];
  }
  if (data["exceptions"] !== undefined) config.exceptions = validateExceptions(data["exceptions"]);
  if (data["legacy"] !== undefined) config.legacy = validateLegacy(data["legacy"]);
  const sources = readSources(data);
  if (sources !== null) config.sources = { doc: sources };
  if (config.legacy && !config.sources) {
    throw new UsageError(`Invalid ${CONFIG_FILE}: "legacy" needs the sources register: add "sources": { "doc": "..." } to the file`);
  }
  if (data["evidenceRoots"] !== undefined) config.evidenceRoots = validateRoots(data["evidenceRoots"], CONFIG_FILE);
  if (data["requirements"] !== undefined) config.requirements = validateRequirements(data["requirements"]);
  if (data["rebuild"] !== undefined) {
    config.rebuild = validateRebuild(data["rebuild"]);
    if (!config.legacy || !config.requirements) {
      throw new UsageError(`Invalid ${CONFIG_FILE}: "rebuild" needs the "legacy" and "requirements" sections (run "engkit init --profile rebuild")`);
    }
  }
  return config;
}

/**
 * Updates `.engkit.json`, keeping any keys engkit does not know about.
 * `update` receives the raw object and returns the new one.
 */
export function updateConfigFile(
  cwd: string,
  update: (raw: Record<string, unknown>) => Record<string, unknown>
): void {
  const next = update(readRaw(cwd));
  writeFileSync(path.join(cwd, CONFIG_FILE), JSON.stringify(next, null, 2) + "\n", "utf-8");
}

/** Path of a managed document, as stored by `init`. Fails with a hint when it is missing. */
export function docPath(config: EngkitConfig, key: DocKey): string {
  const value = config.paths?.[key];
  if (!value) {
    throw new UsageError(`${CONFIG_FILE} has no "paths.${key}". Run "engkit init" first.`);
  }
  return value;
}

/** Precedence: `--lang` flag, then `.engkit.json`, then the default (es). */
export function resolveLang(flag: string | undefined, config: EngkitConfig): Lang {
  if (flag !== undefined) {
    if (!isLang(flag)) throw new UsageError(`Invalid --lang "${flag}". Use "es" or "en".`);
    return flag;
  }
  return projectLang(config);
}

/**
 * The language of a project: its "lang", else Spanish when its paths are the Spanish defaults (projects made
 * before "lang" was stored, or before English became the default), else the default (English).
 */
export function projectLang(config: EngkitConfig): Lang {
  if (config.lang) return config.lang;
  const spanish = ["docs/DECISIONES.md", "BITACORA.md", "docs/pendientes.md", "docs/glosario.md", "docs/diseno-vigente.md"];
  if (Object.values(config.paths ?? {}).some((p) => spanish.includes(p as string))) return "es";
  return DEFAULT_LANG;
}

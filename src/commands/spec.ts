import fs from "node:fs";
import path from "node:path";
import { visibleText } from "../check/text.js";
import { loadConfig, specsDir } from "../config.js";
import { slugify } from "../docs/adr.js";
import { resolveOwner, todayISO, type DocOptions } from "../docs/context.js";
import { parseFrontmatter, yamlScalar } from "../docs/frontmatter.js";
import { itemFiles } from "../docs/pending-store.js";
import { render } from "../docs/render.js";
import { readTemplate, type Lang } from "../i18n/index.js";
import { NegativeError, UsageError } from "../errors.js";

export interface SpecInfo {
  id: string;
  slug: string;
  title: string;
  owner: string | null;
  date: string | null;
  ticket: string | null;
  /** Days since `date`, or null without a valid date. */
  ageDays: number | null;
  /** Checkboxes still unticked, with their line. */
  open: { line: number; text: string }[];
  file: string;
}

const str = (v: unknown): string | null => {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s === "" ? null : s;
};

/** Whole days from `from` to `to` (both YYYY-MM-DD), or null if either is not a date. */
export function daysBetween(from: string | null, to: string): number | null {
  if (from === null || !/^\d{4}-\d{2}-\d{2}$/.test(from)) return null;
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  return Number.isNaN(a) || Number.isNaN(b) ? null : Math.round((b - a) / 86_400_000);
}

/** The unticked `- [ ]` boxes of the visible text (not those in comments or code). */
export function uncheckedBoxes(text: string): { line: number; text: string }[] {
  const raw = text.replace(/\r\n/g, "\n").split("\n");
  const out: { line: number; text: string }[] = [];
  visibleText(text)
    .split("\n")
    .forEach((line, i) => {
      if (/^\s*[-*+]\s+\[ \]/.test(line)) out.push({ line: i + 1, text: (raw[i] ?? "").replace(/^\s*[-*+]\s+\[ \]\s*/, "").trim() });
    });
  return out;
}

export function readSpec(file: string, text: string, today: string): SpecInfo {
  const data = parseFrontmatter(text)?.data ?? {};
  const slug = path.posix.basename(file, ".md");
  const heading = /^#\s+(.*)$/m.exec(visibleText(text));
  const date = str(data["date"]);
  return {
    id: str(data["id"]) ?? `SPEC-${slug}`,
    slug,
    title: heading ? heading[1]!.trim() : "",
    owner: str(data["owner"]),
    date,
    ticket: str(data["ticket"]),
    ageDays: daysBetween(date, today),
    open: uncheckedBoxes(text),
    file,
  };
}

export interface NewSpecOptions extends DocOptions {
  ticket?: string | undefined;
}

/** `engkit new spec "<title>"`: creates `<specs folder>/<slug>.md`. Works without `engkit init`. */
export function runNewSpec(title: string, lang: Lang, options: NewSpecOptions = {}): string {
  const cwd = options.cwd ?? process.cwd();
  const dir = specsDir(loadConfig(cwd));
  const cleanTitle = title.trim();
  const slug = slugify(cleanTitle);
  if (slug === "") throw new UsageError("The spec title must contain letters or numbers.");
  const file = path.posix.join(dir, `${slug}.md`);
  const abs = path.join(cwd, file);
  if (fs.existsSync(abs)) throw new UsageError(`${file} already exists. Use another title, or close it first with "engkit spec close ${slug}".`);

  const date = options.today ?? todayISO();
  const owner = resolveOwner(options.owner, cwd);
  const ticket = (options.ticket ?? "").trim();
  const content = render(readTemplate(lang, "spec.md"), {
    id: `SPEC-${slug}`,
    slug,
    title: cleanTitle,
    owner_yaml: yamlScalar(owner),
    date,
    ticket_yaml: ticket === "" ? "" : yamlScalar(ticket),
  }).replace(/^ticket: $/m, "ticket:");
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content, { encoding: "utf-8", flag: "wx" });
  console.log(`created  ${file}  (SPEC-${slug})`);
  if (owner === "TODO") console.log('note: no owner found (git config user.name is empty); owner is "TODO". Use --owner "<name>".');
  return file;
}

export interface SpecListOptions {
  cwd?: string;
  json?: boolean;
  today?: string;
}

/** Every spec of the project, by file name. */
export function loadSpecs(cwd: string, today: string): SpecInfo[] {
  return itemFiles(cwd, specsDir(loadConfig(cwd))).map((file) => readSpec(file, fs.readFileSync(path.join(cwd, file), "utf-8"), today));
}

/** `engkit spec list`: the open specs, one line each (or JSON). */
export function runSpecList(options: SpecListOptions = {}): SpecInfo[] {
  const cwd = options.cwd ?? process.cwd();
  const specs = loadSpecs(cwd, options.today ?? todayISO());
  if (options.json) {
    console.log(JSON.stringify(specs, null, 2));
  } else if (specs.length === 0) {
    console.log(`No specs in ${specsDir(loadConfig(cwd))}.`);
  } else {
    for (const s of specs) {
      const age = s.ageDays === null ? "?" : `${s.ageDays} d`;
      const ticket = s.ticket ? `  ${s.ticket}` : "";
      console.log(`${s.slug}  ${s.owner ?? "?"}  ${s.date ?? "?"} (${age})  ${s.open.length} unticked${ticket}  ${s.title}  (${s.file})`);
    }
  }
  return specs;
}

export interface SpecCloseOptions {
  cwd?: string;
  /** Delete it even with unticked boxes. */
  force?: boolean;
  today?: string;
}

/**
 * `engkit spec close <spec>`: deletes a finished spec. Refuses (exit 1) while a box is unticked, because those
 * are the things that must outlive it (decisions to ADRs, design changes, open questions).
 */
export function runSpecClose(input: string, options: SpecCloseOptions = {}): string {
  const cwd = options.cwd ?? process.cwd();
  const specs = loadSpecs(cwd, options.today ?? todayISO());
  const wanted = input.trim().replace(/\\/g, "/");
  const spec = specs.find(
    (s) => s.slug === wanted || s.id === wanted || s.file === wanted || s.file === path.posix.normalize(wanted) || `${s.slug}.md` === wanted
  );
  if (!spec) throw new UsageError(`Spec "${input}" not found in ${specsDir(loadConfig(cwd))}. See "engkit spec list".`);

  if (spec.open.length > 0 && !options.force) {
    const lines = spec.open.map((b) => `  ${spec.file}:${b.line}  ${b.text}`).join("\n");
    throw new NegativeError(
      `${spec.file} has ${spec.open.length} unticked box(es); finish them (or move them to an ADR, the design or a pending item) and tick them:\n${lines}\n` +
        `Use --force to delete it anyway.`
    );
  }
  fs.rmSync(path.join(cwd, spec.file));
  console.log(`closed  ${spec.id}  (deleted ${spec.file})`);
  if (spec.open.length > 0) console.log(`note: closed with ${spec.open.length} unticked box(es) (--force).`);
  console.log(`Git keeps its history: git log -- ${spec.file}`);
  return spec.file;
}

import fs from "node:fs";
import path from "node:path";
import { CONFIG_FILE, docPath, layoutOf, loadConfig } from "../config.js";
import { resolveOwner, todayISO, type DocOptions } from "../docs/context.js";
import { formatAdrNumber, nextAdrNumber, slugify } from "../docs/adr.js";
import { parseFrontmatter, setFrontmatterField, yamlScalar } from "../docs/frontmatter.js";
import { formatPendingId, nextPendingNumber } from "../docs/pending.js";
import { readTemplate, type Lang } from "../i18n/index.js";
import { render } from "../docs/render.js";
import { resolveAdr } from "./adr.js";
import { runIndex } from "./index-cmd.js";
import { NegativeError, UsageError } from "../errors.js";

const OWNER_NOTE = 'note: no owner found (git config user.name is empty); owner is "TODO". Use --owner "<name>".';

export const PENDING_TYPES = ["review", "question"] as const;
export type PendingType = (typeof PENDING_TYPES)[number];

/**
 * `engkit new adr "<title>"`: creates the next ADR with status `proposed`.
 * Starts from the project's own ADR template when it still exists, else from the shipped one.
 */
export interface NewAdrOptions extends DocOptions {
  /** ID of an accepted ADR that the new one replaces. */
  supersedes?: string | undefined;
}

export function runNewAdr(title: string, lang: Lang, options: NewAdrOptions = {}): string {
  const cwd = options.cwd ?? process.cwd();
  const config = loadConfig(cwd);
  const adrDir = docPath(config, "adrDir");
  const templateFile = docPath(config, "adrTemplate");

  const cleanTitle = title.trim();
  const slug = slugify(cleanTitle);
  if (slug === "") throw new UsageError("The ADR title must contain letters or numbers.");

  // Validate the ADR to supersede before writing anything.
  const old = options.supersedes !== undefined ? resolveAdr(cwd, options.supersedes) : null;
  if (old && old.status !== "accepted") {
    throw new NegativeError(
      `${old.id} is "${old.status}"; only an "accepted" ADR can be superseded (a "proposed" one can be edited directly).`
    );
  }

  const number = nextAdrNumber(path.join(cwd, adrDir));
  const id = `ADR-${formatAdrNumber(number)}`;
  const date = options.today ?? todayISO();
  const owner = resolveOwner(options.owner, cwd);

  const templateAbs = path.join(cwd, templateFile);
  let text: string;
  if (fs.existsSync(templateAbs)) {
    text = fs.readFileSync(templateAbs, "utf-8");
  } else {
    // The project's template was removed: fall back to the shipped one.
    const vars = { date, owner, owner_yaml: owner };
    text = render(readTemplate(lang, "adr.md"), vars);
  }
  if (!parseFrontmatter(text)) {
    throw new UsageError(`${templateFile} has no valid frontmatter; fix it or delete it to use the built-in template.`);
  }

  text = setFrontmatterField(text, "id", id);
  text = setFrontmatterField(text, "status", "proposed");
  text = setFrontmatterField(text, "date", date);
  text = setFrontmatterField(text, "owner", owner);
  text = setFrontmatterField(text, "supersedes", old ? old.id : "");
  text = setFrontmatterField(text, "superseded_by", "");
  const heading = `# ${id}: ${cleanTitle}`;
  text = /^# .*$/m.test(text) ? text.replace(/^# .*$/m, () => heading) : `${text.trimEnd()}\n\n${heading}\n`;

  const file = path.posix.join(adrDir, `${formatAdrNumber(number)}-${slug}.md`);
  const abs = path.join(cwd, file);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, text, { encoding: "utf-8", flag: "wx" });
  console.log(`created  ${file}  (${id}, status: proposed)`);
  if (owner === "TODO") console.log(OWNER_NOTE);

  if (old) {
    // Only status and superseded_by change in the old ADR; its date and body stay as they were.
    try {
      let oldText = setFrontmatterField(old.text, "status", "superseded");
      oldText = setFrontmatterField(oldText, "superseded_by", id);
      fs.writeFileSync(old.abs, oldText, "utf-8");
    } catch (e) {
      fs.rmSync(abs, { force: true });
      throw e;
    }
    console.log(`updated  ${old.file}  (status: superseded, superseded_by: ${id})`);
  }

  runIndex(lang, options);
  return file;
}

export interface NewPendingOptions extends DocOptions {
  type?: PendingType;
}

/** The number in `last_id` of the pending file (the highest ever given, also when that item was closed). */
function lastIdNumber(text: string): number {
  const value = parseFrontmatter(text)?.data["last_id"];
  const m = /^P-(\d+)$/.exec(String(value ?? "").trim());
  return m ? Number(m[1]) : 0;
}

/**
 * `engkit new pendiente [title]`: in the single file, appends the next P-xx entry (never a number given before,
 * see `last_id`); in the folder layout, creates `<folder>/<slug>.md` with the ID `P-<slug>`.
 */
export function runNewPending(title: string | undefined, lang: Lang, options: NewPendingOptions = {}): string {
  const cwd = options.cwd ?? process.cwd();
  const config = loadConfig(cwd);
  const file = docPath(config, "pending");
  const abs = path.join(cwd, file);
  const dir = layoutOf(config, "pending") === "dir";
  if (!fs.existsSync(abs) || fs.statSync(abs).isDirectory() !== dir) {
    throw new UsageError(
      fs.existsSync(abs)
        ? `${file} is a ${dir ? "file" : "folder"}, but "layout.pending" in ${CONFIG_FILE} is "${dir ? "dir" : "file"}".`
        : `${file} does not exist. Run "engkit init" first.`
    );
  }

  const date = options.today ?? todayISO();
  const owner = resolveOwner(options.owner, cwd);
  const type = options.type ?? "question";
  const heading = (title ?? "").trim() || "TODO";
  const describe =
    lang === "es" ? "TODO: describe el pendiente y enlaza a la fuente." : "TODO: describe the item and link to the source.";

  if (dir) {
    const slug = slugify(heading);
    if (title === undefined || title.trim() === "" || slug === "") {
      throw new UsageError("In the folder layout a pending item needs a title with letters or numbers: its ID comes from it.");
    }
    const id = `P-${slug}`;
    const item = path.posix.join(file, `${slug}.md`);
    if (fs.existsSync(path.join(cwd, item))) throw new UsageError(`${item} already exists (${id}). Use another title.`);
    const content = render(readTemplate(lang, "pending-item.md"), {
      id,
      type,
      owner_yaml: yamlScalar(owner),
      date,
      title: heading,
    });
    fs.writeFileSync(path.join(cwd, item), content, { encoding: "utf-8", flag: "wx" });
    console.log(`created  ${item}  (${id})`);
    if (owner === "TODO") console.log(OWNER_NOTE);
    return id;
  }

  let text = fs.readFileSync(abs, "utf-8");
  const number = Math.max(nextPendingNumber(text), lastIdNumber(text) + 1);
  const id = formatPendingId(number);

  const entry = [
    `### ${id}: ${heading}`,
    "",
    `- type: ${type}`,
    "- status: open",
    `- owner: ${owner}`,
    `- date: ${date}`,
    "",
    describe,
    "",
  ].join("\n");

  // This is a status document: keep its visible date and frontmatter date current.
  if (parseFrontmatter(text)) {
    text = setFrontmatterField(text, "date", date);
    text = setFrontmatterField(text, "last_id", id);
  }
  text = text.replace(/\d{4}-\d{2}-\d{2}(?=\.? <!-- engkit:date -->)/, date);
  text = `${text.trimEnd()}\n\n${entry}`;
  fs.writeFileSync(abs, text, "utf-8");
  console.log(`added  ${id} to ${file}`);
  if (owner === "TODO") console.log(OWNER_NOTE);
  return id;
}

export const HLD_RISKS = ["low", "medium", "high"] as const;
export type HldRisk = (typeof HLD_RISKS)[number];
export const DEFAULT_HLD_DIR = "docs/hld";

const RISK_LABELS: Record<Lang, Record<HldRisk, string>> = {
  es: { low: "bajo", medium: "medio", high: "alto" },
  en: { low: "low", medium: "medium", high: "high" },
};

export interface NewHldOptions extends DocOptions {
  /** Risk level; sets the depth of the safeguards (default: medium). */
  risk?: HldRisk;
  /** Folder of the new HLD, relative to the project (default: docs/hld). */
  dir?: string | undefined;
}

/**
 * `engkit new hld "<title>"`: creates a high-level design document with `status: draft`.
 * Needs no initialized project. Never overwrites a file.
 */
export function runNewHld(title: string, lang: Lang, options: NewHldOptions = {}): string {
  const cwd = options.cwd ?? process.cwd();
  const cleanTitle = title.replace(/\s+/g, " ").trim();
  const slug = slugify(cleanTitle);
  if (slug === "") throw new UsageError("The HLD title must contain letters or numbers.");

  const risk = options.risk ?? "medium";
  if (!(HLD_RISKS as readonly string[]).includes(risk)) {
    throw new UsageError(`--risk must be one of: ${HLD_RISKS.join(", ")}`);
  }

  const dir = (options.dir ?? DEFAULT_HLD_DIR).trim().replaceAll("\\", "/");
  if (dir === "") throw new UsageError("--dir must not be empty.");
  const file = path.posix.join(dir, `${slug}.md`);
  const abs = path.resolve(cwd, file);
  const rel = path.relative(cwd, abs);
  if (rel.startsWith("..") || path.isAbsolute(rel)) throw new UsageError("--dir must be a folder inside the project.");
  if (fs.existsSync(abs)) throw new UsageError(`${file} already exists; use another title or --dir.`);

  const date = options.today ?? todayISO();
  const owner = resolveOwner(options.owner, cwd);
  const text = render(readTemplate(lang, "hld.md"), {
    id: `HLD-${slug}`,
    title: cleanTitle,
    date,
    owner_yaml: yamlScalar(owner),
    risk,
    risk_label: RISK_LABELS[lang][risk],
  });

  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, text, { encoding: "utf-8", flag: "wx" });
  console.log(`created  ${path.posix.normalize(file)}  (status: draft, risk: ${risk})`);
  if (owner === "TODO") console.log(OWNER_NOTE);
  return path.posix.normalize(file);
}

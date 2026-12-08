import path from "node:path";
import { loadEnvSecrets, scanLines, type EnvValue, type ValueFinding } from "../prompt/secrets.js";
import { codeAssignment, isCodeFile } from "./code-values.js";
import type { Changes } from "./diff.js";

/** One part of the request. Everything that is sent goes through a section, so everything is scanned. */
export interface Section {
  /** Shown to the user when something is found in it. */
  label: string;
  /** Heading in the request; sections with the same title as the previous one share it. */
  title: string;
  text: string;
  /** File of a patch section. */
  file?: string;
  /** Previous name of a renamed file. */
  oldFile?: string;
}

/** Control and invisible characters of a name or of a model answer, so they cannot rewrite the terminal. */
export const printable = (text: string): string => text.replace(/[\p{Cc}\p{Cf}]/gu, "?");

export function renderPayload(sections: Section[]): string {
  let title = "";
  const parts: string[] = [];
  for (const s of sections) {
    parts.push(s.title === title ? s.text : `## ${s.title}\n${s.text}`);
    title = s.title;
  }
  return parts.join("\n") + "\n";
}

export function changeSections(changes: Changes): Section[] {
  const sections: Section[] = [];
  const add = (title: string, label: string, lines: string[]) => {
    if (lines.length > 0) sections.push({ title, label, text: lines.join("\n") });
  };
  add(
    "Changed files",
    "list of files",
    changes.files.map((f) => {
      const name = f.oldPath === undefined ? printable(f.path) : `${printable(f.oldPath)} -> ${printable(f.path)}`;
      return `${name} (+${f.added} -${f.deleted})`;
    })
  );
  add(
    "Files whose content is left out",
    "list of files left out",
    changes.omitted.map((f) => `${printable(f.path)} (${f.reason})`)
  );
  for (const f of changes.files) {
    if (f.patch === "") continue;
    sections.push({
      title: "Diff",
      label: `diff of ${printable(f.path)}`,
      text: f.patch.replace(/\n$/, ""),
      file: f.path,
      ...(f.oldPath !== undefined ? { oldFile: f.oldPath } : {}),
    });
  }
  return sections;
}

/** `.env` values of the project root, the current folder and every folder above a changed file. */
export function envValues(root: string, cwd: string, changes: Changes): EnvValue[] {
  const dirs = new Set([path.resolve(root), path.resolve(cwd)]);
  const files = [...changes.files.map((f) => f.path), ...changes.omitted.map((f) => f.path), ...changes.sensitive];
  for (const file of files) {
    for (let dir = path.posix.dirname(file); dir !== "."; dir = path.posix.dirname(dir)) dirs.add(path.resolve(root, dir));
  }
  return [...dirs].flatMap((dir) =>
    loadEnvSecrets(dir).map((v) => ({ ...v, file: path.relative(root, path.join(dir, v.file)) || v.file }))
  );
}

export const API_KEY_KIND = "your ANTHROPIC_API_KEY";
export const OTHER_KEY_KIND = "an API key of your environment";

/** Keys of other tools; their values are also looked for. */
export const OTHER_KEY_VARS = ["OPENAI_API_KEY", "CODEX_API_KEY", "XAI_API_KEY", "CURSOR_API_KEY"];

export const otherKeys = (env: NodeJS.ProcessEnv): string[] =>
  OTHER_KEY_VARS.map((name) => env[name]?.trim() ?? "").filter((value) => value.length >= 8);

export interface PayloadFinding extends ValueFinding {
  label: string;
  /** The file the finding is in; absent outside a diff, and when the file name itself looks like a secret. */
  file?: string;
}

const PRIVATE_KEY_LINES = 100;

/** The header of a private key is the same for every key: its value includes the lines of the key that follow. */
function keyBlock(lines: string[], from: number): string {
  const block = [lines[from]!];
  for (let i = from + 1; i < lines.length && block.length <= PRIVATE_KEY_LINES; i++) {
    if (!/^[ +-]?\s*(?:[A-Za-z0-9+/=]{16,}|-----END )/.test(lines[i]!)) break;
    block.push(lines[i]!);
  }
  return block.map((l) => l.replace(/^[ +-]/, "").trim()).join("\n");
}

/**
 * The secret check of `engkit prompt` over every section; `apiKey` is also looked for. In the diff of a code
 * file an unquoted reference is not a "secret assignment" (see `codeAssignment`); everywhere else it is.
 */
export function scanPayload(sections: Section[], env: EnvValue[], apiKey?: string, others: string[] = []): PayloadFinding[] {
  const key = apiKey !== undefined && apiKey.length >= 8 ? apiKey : undefined;
  return sections.flatMap((s) => {
    const lines = s.text.split("\n");
    // both names of a rename must be code: removed lines come from the old one
    const code = s.file !== undefined && isCodeFile(s.file) && (s.oldFile === undefined || isCodeFile(s.oldFile));
    const findings = scanLines(lines, env, code ? { assignment: codeAssignment(s.file!) } : {}).map((f) =>
      f.kind === "private key" ? { ...f, value: keyBlock(lines, f.line - 1) } : f
    );
    if (key !== undefined) {
      lines.forEach((l, i) => {
        if (l.includes(key)) findings.push({ line: i + 1, kind: API_KEY_KIND, excerpt: "***", value: key });
      });
    }
    for (const other of others) {
      lines.forEach((l, i) => {
        if (l.includes(other)) findings.push({ line: i + 1, kind: OTHER_KEY_KIND, excerpt: "***", value: other });
      });
    }
    // a label holds a file name, which could itself be the secret
    const unsafe = scanLines([s.label], env).length > 0 || [key, ...others].some((k) => k !== undefined && s.label.includes(k));
    return findings.map((f) => ({
      ...f,
      label: unsafe ? "a file whose name looks like a secret" : s.label,
      ...(s.file !== undefined && !unsafe ? { file: s.file } : {}),
    }));
  });
}

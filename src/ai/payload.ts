import path from "node:path";
import { loadEnvSecrets, scanLines, type EnvValue, type TextFinding } from "../prompt/secrets.js";
import type { Changes } from "./diff.js";

/** One part of the request. Everything that is sent goes through a section, so everything is scanned. */
export interface Section {
  /** Shown to the user when something is found in it. */
  label: string;
  /** Heading in the request; sections with the same title as the previous one share it. */
  title: string;
  text: string;
  /** File of a patch section, to list the largest ones. */
  file?: string;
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
    if (f.patch !== "") sections.push({ title: "Diff", label: `diff of ${printable(f.path)}`, text: f.patch.replace(/\n$/, ""), file: f.path });
  }
  return sections;
}

/** `.env` values of the project root, the current folder and every folder above a changed file. */
export function envValues(root: string, cwd: string, changes: Changes): EnvValue[] {
  const dirs = new Set([path.resolve(root), path.resolve(cwd)]);
  const files = [...changes.files.map((f) => f.path), ...changes.omitted.map((f) => f.path), ...changes.envFiles];
  for (const file of files) {
    for (let dir = path.posix.dirname(file); dir !== "."; dir = path.posix.dirname(dir)) dirs.add(path.resolve(root, dir));
  }
  return [...dirs].flatMap((dir) =>
    loadEnvSecrets(dir).map((v) => ({ ...v, file: path.relative(root, path.join(dir, v.file)) || v.file }))
  );
}

export interface PayloadFinding extends TextFinding {
  label: string;
}

/** The secret check of `engkit prompt` over every section; `apiKey` is also looked for. */
export function scanPayload(sections: Section[], env: EnvValue[], apiKey?: string): PayloadFinding[] {
  const options = { allowEnvReferences: true };
  return sections.flatMap((s) => {
    const lines = s.text.split("\n");
    const findings = scanLines(lines, env, options);
    if (apiKey !== undefined && apiKey.length >= 8) {
      lines.forEach((l, i) => {
        if (l.includes(apiKey)) findings.push({ line: i + 1, kind: "your ANTHROPIC_API_KEY", excerpt: "***" });
      });
    }
    // a label holds a file name, which could itself be the secret
    const unsafe = scanLines([s.label], env, options).length > 0 || (apiKey !== undefined && apiKey.length >= 8 && s.label.includes(apiKey));
    return findings.map((f) => ({ ...f, label: unsafe ? "a file whose name looks like a secret" : s.label }));
  });
}

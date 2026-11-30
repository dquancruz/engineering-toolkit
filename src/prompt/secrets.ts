import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { elementLines, type ElementId, type PromptAnswers, ELEMENT_IDS } from "./model.js";

export interface SecretFinding {
  element: ElementId;
  /** 1-based line inside the element's text. */
  line: number;
  kind: string;
  /** Masked excerpt. A secret is never shown in full. */
  excerpt: string;
}

/** A name that suggests a secret, up to the `:` or `=` after it. */
const ASSIGNMENT_NAME = String.raw`\b[\w-]*(?:api[_-]?key|secret|token|passwd|password|private[_-]?key|access[_-]?key)[\w-]*\s*`;
const ASSIGNMENT_HEAD = `${ASSIGNMENT_NAME}[:=]\\s*`;

const PATTERNS: { kind: string; re: RegExp }[] = [
  { kind: "private key", re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
  { kind: "AWS access key", re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { kind: "GitHub token", re: /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})\b/g },
  { kind: "Anthropic API key", re: /\bsk-ant-[A-Za-z0-9_-]{20,}/g },
  { kind: "API key (sk-)", re: /\bsk-(?:proj-|live-|test-)?[A-Za-z0-9_-]{24,}/g },
  { kind: "Slack token", re: /\bxox[abprs]-[A-Za-z0-9-]{10,}/g },
  { kind: "Google API key", re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { kind: "Stripe key", re: /\b[sr]k_(?:live|test)_[0-9A-Za-z]{16,}/g },
  { kind: "JWT", re: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g },
  { kind: "URL with credentials", re: /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]{3,}@[^\s/]+/gi },
  {
    kind: "secret assignment",
    re: new RegExp(`${ASSIGNMENT_HEAD}["']?[A-Za-z0-9/+_=.-]{12,}`, "gi"),
  },
];

/** Shows at most the first 4 characters of a match. */
export function mask(match: string): string {
  const visible = match.length >= 12 ? match.slice(0, 4) : "";
  return `${visible}***`;
}

/** `name=value` assignments: show only the name. */
function maskAssignment(match: string): string {
  const m = /^([^:=]*[:=])/.exec(match);
  return m ? `${m[1]}***` : mask(match);
}

const SECRET_NAME = /(key|secret|token|passw|pwd|credential|private|auth|signature|cert|dsn)/i;
const PLACEHOLDERS = /^(true|false|null|undefined|changeme|change-me|example|your[-_ ].*|xxx+|\*+|<.*>)$/i;

export interface EnvValue {
  name: string;
  file: string;
  value: string;
}

/**
 * Values from `.env` and `.env.*` in `cwd` (not `.env.example` and similar) that look secret: the variable
 * name suggests a secret, or the value matches a token pattern. Read in memory only; values are never printed.
 */
export function loadEnvSecrets(cwd: string): EnvValue[] {
  if (!existsSync(cwd)) return [];
  const out: EnvValue[] = [];
  for (const name of readdirSync(cwd)) {
    if (!/^\.env(\..+)?$/.test(name) || /\.(example|sample|template|dist)$/i.test(name)) continue;
    const file = path.join(cwd, name);
    if (!statSync(file).isFile()) continue;
    for (const raw of readFileSync(file, "utf-8").split(/\r?\n/)) {
      const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(raw);
      if (!m || m[1]!.startsWith("#")) continue;
      const value = m[2]!.replace(/^(["'])(.*)\1$/, "$2");
      if (value.length < 8 || PLACEHOLDERS.test(value)) continue;
      const looksSecret = SECRET_NAME.test(m[1]!) || PATTERNS.some((p) => new RegExp(p.re.source, p.re.flags.replace("g", "")).test(value));
      if (looksSecret) out.push({ name: m[1]!, file: name, value });
    }
  }
  return out;
}

export interface TextFinding {
  /** 1-based line. */
  line: number;
  kind: string;
  /** Masked excerpt. A secret is never shown in full. */
  excerpt: string;
}

export interface ValueFinding extends TextFinding {
  /** The secret itself, to tell findings apart. Never print or store it. */
  value: string;
}

export interface ScanOptions {
  /**
   * Replaces the "secret assignment" rule: called for every assignment to a name that suggests a secret,
   * whatever follows, with the match ending where the value starts. Returns the value that makes it a finding,
   * or null. The other patterns are not affected.
   */
  assignment?: (text: string, index: number, match: string) => string | null;
}

/** The value assigned at `start`: what is inside the quotes, or the text up to the next space. */
export function assignedValue(text: string, start: number): string {
  const rest = text.slice(start);
  const quoted = /^(["'`])((?:\\.|(?!\1)[^\\])*)/.exec(rest);
  return quoted ? quoted[2]! : /^\S*/.exec(rest)![0].replace(/[;,)\]}]+$/, "");
}

/** Looks for secrets in `lines`. `env` are the values returned by `loadEnvSecrets`. */
export function scanLines(lines: string[], env: EnvValue[] = [], options: ScanOptions = {}): ValueFinding[] {
  const findings: ValueFinding[] = [];
  lines.forEach((text, i) => {
    const line = i + 1;
    for (const { kind, re } of PATTERNS) {
      const assignment = kind === "secret assignment";
      const search = assignment && options.assignment ? new RegExp(`${ASSIGNMENT_NAME}[:=]+\\s*`, "gi") : new RegExp(re.source, re.flags);
      for (const m of text.matchAll(search)) {
        if (!assignment) {
          findings.push({ line, kind, excerpt: mask(m[0]), value: m[0] });
          continue;
        }
        const value = options.assignment
          ? options.assignment(text, m.index, m[0])
          : assignedValue(text, m.index + /^[^:=]*[:=]\s*/.exec(m[0])![0].length);
        if (value !== null) findings.push({ line, kind, excerpt: maskAssignment(m[0]), value });
      }
    }
    for (const e of env) {
      if (text.includes(e.value)) findings.push({ line, kind: "value from an .env file", excerpt: `${e.file}:${e.name}`, value: e.value });
    }
  });
  return unique(findings, (f) => `${f.line}:${f.kind}:${f.value}`);
}

function unique<T>(items: T[], key: (item: T) => string): T[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const k = key(item);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Looks for secrets in every element of a prompt. */
export function scanForSecrets(answers: PromptAnswers, env: EnvValue[] = []): SecretFinding[] {
  return ELEMENT_IDS.flatMap((element) => {
    const findings = scanLines(elementLines(answers, element), env).map(({ value: _value, ...f }) => ({ element, ...f }));
    // The same text can match two patterns (for example "sk-" key assigned to API_KEY): keep one finding per line and excerpt.
    return unique(findings, (f) => `${f.line}:${f.excerpt}`);
  });
}

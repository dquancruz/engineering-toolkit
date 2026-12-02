import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { API_KEY_KIND, OTHER_KEY_KIND, type PayloadFinding } from "./payload.js";
import { UsageError } from "../errors.js";

export const BASELINE_FILE = ".engkit-secrets-baseline.json";

export interface BaselineEntry {
  /** SHA-256 of file, rule and value. The value itself is never stored. */
  fingerprint: string;
  file: string;
  rule: string;
  /** Why a person accepted it. */
  reason: string;
}

export class BaselineError extends UsageError {}

export function fingerprint(file: string, rule: string, value: string): string {
  return createHash("sha256").update(JSON.stringify([file, rule, value.trim()])).digest("hex");
}

/** Real secrets by definition, and findings outside a file, cannot be accepted. Returns why, or null. */
export function notAcceptable(finding: PayloadFinding): string | null {
  if (finding.kind === API_KEY_KIND) return "it is the API key in use";
  if (finding.kind === OTHER_KEY_KIND) return "it is an API key of your environment";
  if (finding.kind === "value from an .env file") return "it is a value of one of your .env files";
  if (finding.file === undefined) return "it is not in the diff of a file";
  return null;
}

const FIELDS = ["fingerprint", "file", "rule", "reason"] as const;

/** The accepted findings of the repository; a missing file accepts nothing, an invalid one is an error. */
export function readBaseline(root: string): BaselineEntry[] {
  const file = path.join(root, BASELINE_FILE);
  if (!fs.existsSync(file)) return [];
  const fail = (message: string): never => {
    throw new BaselineError(`Invalid ${BASELINE_FILE}: ${message}`);
  };

  let data: unknown;
  try {
    data = JSON.parse(fs.readFileSync(file, "utf-8"));
  } catch {
    fail("it is not valid JSON");
  }
  const { version, findings, ...rest } = (data ?? {}) as Record<string, unknown>;
  if (version !== 1 || !Array.isArray(findings) || Object.keys(rest).length > 0) fail('expected { "version": 1, "findings": [...] }');

  return (findings as unknown[]).map((entry, i) => {
    const where = `findings[${i}]`;
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) fail(`${where} must be an object`);
    const raw = entry as Record<string, unknown>;
    if (Object.keys(raw).some((k) => !(FIELDS as readonly string[]).includes(k))) fail(`${where} may only have ${FIELDS.join(", ")}`);
    for (const key of FIELDS) {
      const value = raw[key];
      if (typeof value !== "string" || value.trim() === "") fail(`${where} needs a "${key}"${key === "reason" ? " saying why it was accepted" : ""}`);
    }
    if (!/^[0-9a-f]{64}$/.test(raw["fingerprint"] as string)) fail(`${where}.fingerprint must be a SHA-256 in hexadecimal`);
    return raw as unknown as BaselineEntry;
  });
}

const identity = (e: Pick<BaselineEntry, "fingerprint" | "file" | "rule">) => JSON.stringify([e.fingerprint, e.file, e.rule]);

/** The entry that would accept `finding`. */
export function entryFor(finding: PayloadFinding & { file: string }, reason: string): BaselineEntry {
  return { fingerprint: fingerprint(finding.file, finding.kind, finding.value), file: finding.file, rule: finding.kind, reason };
}

/** Findings the baseline does not accept, and how many it does. File and rule must match what is written in it. */
export function applyBaseline(findings: PayloadFinding[], baseline: BaselineEntry[]): { rest: PayloadFinding[]; accepted: number } {
  const known = new Set(baseline.map(identity));
  const rest = findings.filter((f) => notAcceptable(f) !== null || !known.has(identity(entryFor(f as PayloadFinding & { file: string }, ""))));
  return { rest, accepted: findings.length - rest.length };
}

export function writeBaseline(root: string, entries: BaselineEntry[]): void {
  fs.writeFileSync(path.join(root, BASELINE_FILE), JSON.stringify({ version: 1, findings: entries }, null, 2) + "\n", "utf-8");
}

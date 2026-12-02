/** The hook files of Cursor and Codex. Pure: they take the file text and return the new text. */
import { UsageError } from "../errors.js";
import { GUARD_MARKER, isGuardGroup } from "../agent/merge.js";
import type { MergeResult } from "../agent/merge.js";

export const CURSOR_HOOKS_FILE = ".cursor/hooks.json";
export const CODEX_HOOKS_FILE = ".codex/hooks.json";
export const CODEX_RULES_FILE = ".codex/rules/engkit.rules";

/**
 * Shell commands go through beforeShellExecution, the only one of the two where Cursor enforces "ask"
 * (https://docs.grok.com/build/agents-window/hooks).
 */
export const CURSOR_EVENTS: { event: string; matcher?: string }[] = [
  { event: "beforeShellExecution" },
  { event: "beforeReadFile" },
  { event: "preToolUse", matcher: "Read|Write|Grep|Delete" },
];

export const cursorCommand = (guard: string) => `node ${guard} --format cursor`;

/**
 * Codex takes a command line, not a list of arguments, and may start in a subfolder, so the guard is found
 * from the git root. The same line works in sh, cmd and PowerShell: no variables and no `$(...)`. Anything
 * that fails exits 2, because Codex does not document what other codes do.
 */
export function codexCommand(guard: string): string {
  return (
    `node -e "Promise.resolve().then(()=>{const r=require('child_process').execFileSync('git',['rev-parse','--show-toplevel']).toString().trim();` +
    `return import(require('url').pathToFileURL(r+'/${guard}').href).then(m=>m.main('codex',r))})` +
    `.catch(e=>{console.error('engkit-guard: '+e.message);process.exit(2)})"`
  );
}

export const CODEX_MATCHER = "Bash|apply_patch";

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function parse(existing: string | null, file: string): Record<string, unknown> {
  if (existing === null || existing.trim() === "") return {};
  let data: unknown;
  try {
    data = JSON.parse(existing);
  } catch (e) {
    throw new HooksError(`${file} is not valid JSON (${e instanceof Error ? e.message : String(e)}). Fix it first; nothing was changed.`);
  }
  if (!isObject(data)) throw new HooksError(`${file} must contain a JSON object. Nothing was changed.`);
  return data;
}

export class HooksError extends UsageError {}

function hooksOf(data: Record<string, unknown>, file: string): Record<string, unknown> {
  const hooks = data["hooks"] ?? {};
  if (!isObject(hooks)) throw new HooksError(`"hooks" in ${file} must be an object. Nothing was changed.`);
  return hooks;
}

function listOf(hooks: Record<string, unknown>, event: string, file: string): unknown[] {
  const list = hooks[event] ?? [];
  if (!Array.isArray(list)) throw new HooksError(`"hooks.${event}" in ${file} must be an array. Nothing was changed.`);
  return list;
}

/** Replaces the entry of engkit where it is, or appends it. */
function upsert(list: unknown[], isOurs: (entry: unknown) => boolean, entry: unknown): unknown[] {
  const at = list.findIndex(isOurs);
  const next = [...list];
  if (at === -1) next.push(entry);
  else next[at] = entry;
  return next;
}

function result(existing: string | null, data: Record<string, unknown>): MergeResult {
  const changed = existing === null || JSON.stringify(parse(existing, "")) !== JSON.stringify(data);
  return { text: changed ? JSON.stringify(data, null, 2) + "\n" : existing!, changed, warnings: [] };
}

export const isCursorGuard = (entry: unknown) =>
  isObject(entry) && typeof entry["command"] === "string" && entry["command"].includes(GUARD_MARKER);

export function mergeCursorHooks(existing: string | null, guard: string): MergeResult {
  const data = parse(existing, CURSOR_HOOKS_FILE);
  const hooks = { ...hooksOf(data, CURSOR_HOOKS_FILE) };
  for (const { event, matcher } of CURSOR_EVENTS) {
    const entry = { command: cursorCommand(guard), ...(matcher ? { matcher } : {}), failClosed: true, timeout: 10 };
    hooks[event] = upsert(listOf(hooks, event, CURSOR_HOOKS_FILE), isCursorGuard, entry);
  }
  return result(existing, { ...data, version: data["version"] ?? 1, hooks });
}

export function mergeCodexHooks(existing: string | null, guard: string): MergeResult {
  const data = parse(existing, CODEX_HOOKS_FILE);
  const hooks = { ...hooksOf(data, CODEX_HOOKS_FILE) };
  const group = { matcher: CODEX_MATCHER, hooks: [{ type: "command", command: codexCommand(guard), timeout: 10 }] };
  hooks["PreToolUse"] = upsert(listOf(hooks, "PreToolUse", CODEX_HOOKS_FILE), isGuardGroup, group);
  return result(existing, { ...data, hooks });
}

export const CODEX_TRUST_NOTE =
  "Codex loads the hooks and rules of a project only when you trust the project, and runs a hook only after you " +
  "review it with /hooks (again each time it changes). Until then the guard does nothing in Codex.";

import { CommanderError } from "commander";
import { fileURLToPath } from "node:url";
import { PromptCancelled } from "./prompt/asker.js";

/** The exit codes of every command (see COMPATIBILITY.md). */
export const EXIT = {
  /** Done, or nothing to do. */
  OK: 0,
  /** It ran and the result is negative: findings, a failed validation, something blocked, refused or failed. */
  NEGATIVE: 1,
  /** It could not run: wrong usage, input or configuration, or a missing requirement. */
  USAGE: 2,
  /** A bug in engkit (EX_SOFTWARE of sysexits). */
  INTERNAL: 70,
  /** Cancelled with Ctrl+C at a question. */
  CANCELLED: 130,
} as const;

/** Wrong usage, input or configuration, or a missing requirement (exit 2). The message is shown. */
export class UsageError extends Error {}

/** The command ran and the answer is "no" (exit 1). The message is shown. */
export class NegativeError extends Error {}

export const ISSUES_URL = "https://github.com/dquancruz/engineering-toolkit/issues";

/** An error of the operating system (a file, a folder, a process): the environment, not a bug. */
function isSystemError(e: unknown): e is NodeJS.ErrnoException {
  const error = e as NodeJS.ErrnoException;
  return error instanceof Error && typeof error.code === "string" && typeof error.syscall === "string";
}

const here = new URL(".", import.meta.url);
/** The folder of engkit's own code, as stack traces may write it. */
const ROOTS = [here.href, fileURLToPath(here).replaceAll("\\", "/")];

/** `file.js:line:column` of the frames inside engkit. Nothing else of the stack is kept. */
function ownFrames(error: Error): string[] {
  // the message is removed first: it is part of the stack and may contain private data
  const stack = (error.stack ?? "").replace(error.message, "").replaceAll("\\", "/");
  const frames: string[] = [];
  for (const line of stack.split("\n")) {
    if (!/^\s+at /.test(line)) continue;
    const root = ROOTS.find((r) => line.includes(r));
    if (root === undefined) continue;
    const frame = /^[A-Za-z0-9_./-]+\.[jt]s:\d+:\d+/.exec(line.slice(line.indexOf(root) + root.length))?.[0];
    if (frame !== undefined) frames.push(frame);
  }
  return frames.slice(0, 10);
}

/**
 * What to print for an unexpected error. It never includes the message, the arguments or absolute paths, which
 * may hold private data: only versions, the kind of error and where in engkit it happened.
 */
export function internalErrorReport(error: unknown, version: string): string {
  const name = error instanceof Error ? error.constructor.name : typeof error;
  return [
    "engkit: internal error. This is probably a bug in engkit.",
    `Please report it at ${ISSUES_URL}`,
    "Include the command you ran (without private values) and these lines:",
    `  engkit ${version}, Node ${process.version}, ${process.platform} ${process.arch}`,
    `  ${/^[A-Za-z]{1,60}$/.test(name) ? name : "Error"}`,
    ...(error instanceof Error ? ownFrames(error).map((f) => `    at ${f}`) : []),
  ].join("\n");
}

/** The exit code of an error that no command handled, after printing what the user needs to know. */
export function handleFailure(error: unknown, version: string, err: (line: string) => void = (l) => console.error(l)): number {
  // commander has already printed its message, the help or the version
  if (error instanceof CommanderError) return error.exitCode === 0 ? EXIT.OK : EXIT.USAGE;
  if (error instanceof PromptCancelled) {
    err("Cancelled.");
    return EXIT.CANCELLED;
  }
  if (error instanceof NegativeError) {
    err(error.message);
    return EXIT.NEGATIVE;
  }
  if (error instanceof UsageError || isSystemError(error)) {
    err(error.message);
    return EXIT.USAGE;
  }
  err(internalErrorReport(error, version));
  return EXIT.INTERNAL;
}

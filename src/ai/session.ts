import { loadConfig, type AiConfig } from "../config.js";
import { isRepository, runGit } from "../git/exec.js";
import type { Lang } from "../i18n/index.js";
import { PromptCancelled, clackAsker, type Asker } from "../prompt/asker.js";
import type { EnvValue } from "../prompt/secrets.js";
import { createAnthropicClient } from "./anthropic.js";
import { checkCodex, createCodexClient, runCodex, type CliRunner } from "./codex.js";
import { BASELINE_FILE, BaselineError, applyBaseline, notAcceptable, readBaseline } from "./baseline.js";
import { AiError, DEFAULT_BASE_URL, DEFAULT_MODEL, type AiReply, type ClientFactory } from "./client.js";
import { CollectError, type Changes } from "./diff.js";
import { cleanAnswer } from "./output.js";
import { otherKeys, printable, renderPayload, scanPayload, type Section } from "./payload.js";

export const EXIT_OK = 0;
export const EXIT_BLOCKED = 1;
export const EXIT_USAGE = 2;
export const EXIT_CANCELLED = 130;

export const DEFAULT_MAX_DIFF_CHARS = 100_000;
export const DEFAULT_MAX_OUTPUT_TOKENS = { commit: 1024, pr: 4096 } as const;

export interface AiOptions {
  dryRun?: boolean;
  /** Skip the confirmation before sending (never the one before committing or creating). */
  yes?: boolean;
}

export interface AiDeps {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  asker?: Asker;
  /** Whether a person can answer questions. */
  isTTY?: boolean;
  /** Whether stdout is shown on the terminal. */
  stdoutIsTTY?: boolean;
  out?: (text: string) => void;
  err?: (text: string) => void;
  createClient?: ClientFactory;
  /** Runs the Codex CLI (tests pass a fake). */
  codex?: CliRunner;
}

/** Ends the command with a message and an exit code. */
export class Stop extends Error {
  constructor(
    readonly code: number,
    message: string
  ) {
    super(message);
  }
}

export interface Session {
  cwd: string;
  /** Top folder of the repository. */
  root: string;
  env: NodeJS.ProcessEnv;
  config: AiConfig;
  apiKey: string | undefined;
  isTTY: boolean;
  stdoutIsTTY: boolean;
  asker: () => Asker;
  out: (text: string) => void;
  err: (text: string) => void;
  createClient: ClientFactory;
  codex: CliRunner;
}

const ENABLE = '  { "ai": { "enabled": true } }';

const DISABLED: Record<Lang, string> = {
  es:
    "engkit ai está desactivado en esta carpeta.\n" +
    "Para activarlo, añade esto a .engkit.json:\n" +
    `${ENABLE}\n` +
    "Atención: al activarlo, el diff, los nombres de archivo y los mensajes de commit se envían a un servicio\n" +
    "externo (la API de Anthropic). Revisa antes la política de tu organización. Además hace falta\n" +
    "ANTHROPIC_API_KEY en el entorno, y cada llamada tiene costo.",
  en:
    "engkit ai is turned off in this folder.\n" +
    "To turn it on, add this to .engkit.json:\n" +
    `${ENABLE}\n` +
    "Warning: once on, the diff, file names and commit messages are sent to an external service\n" +
    "(the Anthropic API). Check your organization's policy first. It also needs ANTHROPIC_API_KEY\n" +
    "in the environment, and every call has a cost.",
};

/**
 * Runs an `engkit ai` command: checks the opt-in before anything is read, hides the API key in all output
 * and turns expected failures into a message and an exit code.
 */
const DISABLED_CODEX: Record<Lang, string> = {
  es:
    "engkit ai está desactivado en esta carpeta.\n" +
    "Para activarlo, añade esto a .engkit.json:\n" +
    '  { "ai": { "enabled": true, "provider": "codex" } }\n' +
    "Atención: al activarlo, el diff, los nombres de archivo y los mensajes de commit se envían a un servicio\n" +
    "externo (OpenAI, con tu CLI de Codex). Revisa antes la política de tu organización. engkit lo ejecuta\n" +
    "en una carpeta vacía y sin herramientas, pero no puede garantizar qué hace el CLI por dentro.",
  en:
    "engkit ai is turned off in this folder.\n" +
    "To turn it on, add this to .engkit.json:\n" +
    '  { "ai": { "enabled": true, "provider": "codex" } }\n' +
    "Warning: once on, the diff, file names and commit messages are sent to an external service\n" +
    "(OpenAI, through your Codex CLI). Check your organization's policy first. engkit runs it in an empty\n" +
    "folder with its tools turned off, but it cannot guarantee what the CLI does inside.",
};

export async function withSession(lang: Lang, deps: AiDeps, run: (session: Session) => Promise<number>): Promise<number> {
  const cwd = deps.cwd ?? process.cwd();
  const env = deps.env ?? process.env;
  const apiKey = env["ANTHROPIC_API_KEY"]?.trim() || undefined;
  const secrets = [...(apiKey !== undefined && apiKey.length >= 8 ? [apiKey] : []), ...otherKeys(env)];
  const redact = (text: string) => secrets.reduce((t, secret) => t.replaceAll(secret, "***"), text);
  const write = deps.out ?? ((t: string) => void process.stdout.write(t));
  const writeError = deps.err ?? ((t: string) => void process.stderr.write(t));
  const out = (t: string) => write(redact(t));
  const err = (t: string) => writeError(redact(t));

  try {
    const config = loadConfig(cwd).ai;
    if (config?.enabled !== true) throw new Stop(EXIT_USAGE, (config?.provider === "codex" ? DISABLED_CODEX : DISABLED)[lang]);
    if (!isRepository(cwd)) throw new Stop(EXIT_USAGE, "error: not inside a git repository.");
    const root = runGit(cwd, ["rev-parse", "--show-toplevel"]).stdout.replace(/\r?\n$/, "");

    return await run({
      cwd,
      root,
      env,
      config,
      apiKey,
      isTTY: deps.isTTY ?? Boolean(process.stdin.isTTY && process.stderr.isTTY),
      stdoutIsTTY: deps.stdoutIsTTY ?? Boolean(process.stdout.isTTY),
      asker: () => deps.asker ?? clackAsker(),
      out,
      err,
      createClient: deps.createClient ?? createAnthropicClient,
      codex: deps.codex ?? runCodex,
    });
  } catch (e) {
    if (e instanceof Stop) {
      err(`${e.message}\n`);
      return e.code;
    }
    if (e instanceof PromptCancelled) {
      err("Cancelled.\n");
      return EXIT_CANCELLED;
    }
    if (e instanceof AiError) {
      err(`error: ${e.message}\n`);
      return EXIT_BLOCKED;
    }
    if (e instanceof CollectError || e instanceof BaselineError) {
      err(`error: ${e.message}\n`);
      return EXIT_USAGE;
    }
    // never let an unexpected error print the key; the error keeps its kind, which decides the exit code
    if (!(e instanceof Error)) throw new Error(redact(String(e)));
    e.message = redact(e.message);
    throw e;
  }
}

export interface Request {
  command: keyof typeof DEFAULT_MAX_OUTPUT_TOKENS;
  system: string;
  sections: Section[];
  changes: Changes;
  envValues: EnvValue[];
  options: AiOptions;
  /** Checks that must pass before anything is sent (not run with --dry-run). */
  preflight?: () => void;
}

const count = (n: number) => n.toLocaleString("en-US");

function destination(env: NodeJS.ProcessEnv): { baseURL: string; shown: string } {
  const baseURL = env["ANTHROPIC_BASE_URL"]?.trim() || DEFAULT_BASE_URL;
  try {
    // `origin` leaves out credentials, path and query
    return { baseURL, shown: new URL(baseURL).origin };
  } catch {
    throw new Stop(EXIT_USAGE, "error: ANTHROPIC_BASE_URL is not a valid URL.");
  }
}

function sizeMessage(sections: Section[], size: number, limit: number): string {
  const largest = sections
    .filter((s) => s.file !== undefined)
    .sort((a, b) => b.text.length - a.text.length)
    .slice(0, 5)
    .map((s) => `  ${count(s.text.length).padStart(9)}  ${printable(s.file!)}`);
  return (
    `Blocked: ${count(size)} characters would be sent and the limit is ${count(limit)}. Nothing was sent, and nothing is cut to fit.\n` +
    (largest.length > 0 ? `Largest files in the diff:\n${largest.join("\n")}\n` : "") +
    'Split the change into smaller commits, or raise "ai.maxDiffChars" in .engkit.json (a larger request costs more).'
  );
}

/**
 * Secret check, size limit, summary, confirmation and the call. Returns the cleaned answer, or null with
 * --dry-run.
 */
export async function send(session: Session, request: Request): Promise<string | null> {
  const { err, config } = session;
  const { sections, changes, options } = request;

  const { rest: findings, accepted } = applyBaseline(
    scanPayload(sections, request.envValues, session.apiKey, otherKeys(session.env)),
    readBaseline(session.root)
  );
  if (findings.length > 0) {
    for (const f of findings) err(`secret   [${f.label}, line ${f.line}] ${f.kind}: ${f.excerpt}\n`);
    const reviewable = findings.some((f) => notAcceptable(f) === null);
    throw new Stop(
      EXIT_BLOCKED,
      "Blocked: what would be sent looks like it contains a secret, so nothing was sent.\n" +
        "Remove it from the change (and replace it if it was ever committed), or write this text yourself. There is no option to send it anyway." +
        (reviewable
          ? `\nIf you reviewed a finding in a file and it is not a secret, accept it with: engkit ai baseline add --reason "..." (staged changes; written to ${BASELINE_FILE}).`
          : "")
    );
  }

  const user = renderPayload(sections);
  const limit = config.maxDiffChars ?? DEFAULT_MAX_DIFF_CHARS;
  if (user.length > limit) throw new Stop(EXIT_BLOCKED, sizeMessage(sections, user.length, limit));

  const provider = config.provider === "codex" ? codexProvider(session) : anthropicProvider(session, request.command);
  const chars = user.length + request.system.length;

  for (const f of changes.files) err(`${f.patch === "" ? "listed  " : "include "} ${printable(f.path)}\n`);
  for (const f of changes.omitted) err(`left out ${printable(f.path)}  (${f.reason}: only the name is sent)\n`);
  for (const f of changes.sensitive) err(`left out ${printable(f)}  (sensitive file: nothing is sent)\n`);
  if (accepted > 0) err(`accepted ${accepted} finding(s) listed in ${BASELINE_FILE}\n`);
  err(
    `to send  ${count(chars)} characters, about ${count(Math.ceil(chars / 3))} tokens (local estimate)\n` +
      `model    ${provider.model}\n` +
      `to       ${provider.shown}\n`
  );

  if (options.dryRun) {
    err("dry run: the secret and size checks passed; nothing was sent.\n");
    return null;
  }
  provider.check();
  request.preflight?.();
  if (!options.yes) {
    if (!session.isTTY) throw new Stop(EXIT_USAGE, "error: confirming needs a terminal. Nothing was sent (use --yes to send without asking).");
    if (!(await session.asker().confirm({ message: `Send this to ${provider.shown}?`, initialValue: false }))) {
      throw new Stop(EXIT_BLOCKED, "Nothing was sent.");
    }
  }

  const reply = await provider.generate(request.system, user);
  if (reply.inputTokens !== undefined) err(`used     ${count(reply.inputTokens)} input and ${count(reply.outputTokens ?? 0)} output tokens\n`);
  const text = cleanAnswer(reply.text);
  if (text === "") throw new AiError("the model returned an empty answer.");
  return text;
}

/** Who receives the request. `check` fails before anything is asked or sent. */
interface Provider {
  model: string;
  shown: string;
  check: () => void;
  generate: (system: string, user: string) => Promise<AiReply>;
}

function anthropicProvider(session: Session, command: Request["command"]): Provider {
  const model = session.config.model ?? DEFAULT_MODEL;
  const maxTokens = session.config.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS[command];
  const target = destination(session.env);
  return {
    model: `${model} (up to ${count(maxTokens)} output tokens)`,
    shown: target.shown,
    check: () => {
      if (session.apiKey === undefined) {
        throw new Stop(EXIT_USAGE, "error: ANTHROPIC_API_KEY is not set. Set it in your environment; engkit never reads it from a file.");
      }
    },
    generate: async (system, user) => {
      const client = await session.createClient({ apiKey: session.apiKey!, baseURL: target.baseURL });
      return client.generate({ model, maxTokens, system, user });
    },
  };
}

function codexProvider(session: Session): Provider {
  const { model, maxOutputTokens } = session.config;
  return {
    model: `${model ?? "the default of the Codex CLI"}${maxOutputTokens === undefined ? "" : ' ("ai.maxOutputTokens" does not apply)'}`,
    shown: "OpenAI, through your Codex CLI",
    check: () => {
      try {
        checkCodex(session.env, session.codex);
      } catch (e) {
        // a missing program or session is a missing requirement, not a failure of the service
        throw e instanceof AiError ? new Stop(EXIT_USAGE, `error: ${e.message}`) : e;
      }
    },
    generate: (system, user) =>
      createCodexClient(session.env, session.codex, model).generate({ model: model ?? "", maxTokens: 0, system, user }),
  };
}

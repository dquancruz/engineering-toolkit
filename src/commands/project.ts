import * as clack from "@clack/prompts";
import { NegativeError, UsageError } from "../errors.js";
import { PromptCancelled } from "../prompt/asker.js";
import {
  createClient,
  type Fetch,
  type LogKind,
  type ProjectSummary,
  type Status,
} from "../project-tracker/client.js";
import {
  ENV_TOKEN,
  ENV_URL,
  isTokenShape,
  loadCredentials,
  normalizeUrl,
  removeCredentials,
  requireCredentials,
  saveCredentials,
  type CredentialsDeps,
} from "../project-tracker/credentials.js";
import { resolveProject } from "../project-tracker/resolve.js";

/** What the commands need from the outside world; tests replace all of it. */
export interface ProjectDeps extends CredentialsDeps {
  cwd?: string;
  fetch?: Fetch;
  /** Reads the token: stdin when it is piped, else a hidden prompt. */
  readToken?: () => Promise<string>;
  now?: () => Date;
}

const STATUS_LABEL: Record<Status, string> = {
  idea: "idea",
  en_progreso: "in progress",
  pausado: "paused",
  lanzado: "launched",
  archivado: "archived",
};

const KIND_LABEL: Record<LogKind, string> = {
  avance: "progress",
  decision: "decision",
  bloqueo: "blocker",
  idea: "idea",
};

/** English names and the API's own values. */
const KIND_ALIASES: Record<string, LogKind> = {
  progress: "avance",
  avance: "avance",
  decision: "decision",
  "decisión": "decision",
  blocker: "bloqueo",
  bloqueo: "bloqueo",
  idea: "idea",
};

const STATUS_ALIASES: Record<string, Status> = {
  idea: "idea",
  "in-progress": "en_progreso",
  en_progreso: "en_progreso",
  paused: "pausado",
  pausado: "pausado",
  launched: "lanzado",
  lanzado: "lanzado",
  archived: "archivado",
  archivado: "archivado",
};

export function parseKind(input: string): LogKind {
  const kind = KIND_ALIASES[input.trim().toLowerCase()];
  if (!kind) throw new UsageError(`--kind must be one of: progress, decision, blocker, idea.`);
  return kind;
}

export function parseStatus(input: string): Status {
  const status = STATUS_ALIASES[input.trim().toLowerCase()];
  if (!status) throw new UsageError(`--status must be one of: ${["idea", "in-progress", "paused", "launched", "archived"].join(", ")}.`);
  return status;
}

const client = (deps: ProjectDeps) => createClient(requireCredentials(deps), deps.fetch);

function daysAgo(iso: string, now: Date): string {
  const days = Math.floor((now.getTime() - Date.parse(iso)) / 86_400_000);
  return days <= 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`;
}

async function defaultReadToken(): Promise<string> {
  if (!process.stdin.isTTY) {
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
    return Buffer.concat(chunks).toString("utf-8").trim();
  }
  const value = await clack.password({
    message: "Token (Project Tracker → Profile → API tokens)",
    output: process.stderr,
  });
  if (clack.isCancel(value)) throw new PromptCancelled();
  return value.trim();
}

// ---------------------------------------------------------------------------
// login / logout
// ---------------------------------------------------------------------------

export interface LoginOptions {
  url?: string;
}

/** `engkit project login`: checks the token against the API and stores it. Exit 0 ok, 2 bad URL or token. */
export async function runProjectLogin(options: LoginOptions, deps: ProjectDeps = {}): Promise<number> {
  const env = deps.env ?? process.env;
  const known = (() => {
    try {
      return loadCredentials({ ...deps, env: {} });
    } catch {
      return null;
    }
  })();
  const rawUrl = options.url ?? env[ENV_URL] ?? known?.url;
  if (!rawUrl) throw new UsageError("Pass --url with the URL of the Project Tracker API (for example https://my-api.up.railway.app).");
  const url = normalizeUrl(rawUrl);

  const token = (await (deps.readToken ?? defaultReadToken)()).trim();
  if (!isTokenShape(token)) {
    throw new UsageError('That does not look like a Project Tracker token (they start with "pt_"). Nothing was saved.');
  }

  const me = await createClient({ url, token, source: "file" }, deps.fetch).me();
  const file = saveCredentials(url, token, deps);
  console.log(`Logged in to ${url} as ${me.name} <${me.email}>.`);
  console.log(`Token saved in ${file} (readable by you only).`);
  if (env[ENV_TOKEN]?.trim() || env[ENV_URL]?.trim()) {
    console.error(`Note: ${ENV_URL} / ${ENV_TOKEN} are set and take precedence over the saved login.`);
  }
  return 0;
}

/** `engkit project logout`: deletes the saved token (it is not revoked; do that in the app). */
export function runProjectLogout(deps: ProjectDeps = {}): number {
  if (removeCredentials(deps)) {
    console.log("Saved token deleted. It still works until you revoke it in Profile → API tokens.");
  } else {
    console.log("No saved login.");
  }
  return 0;
}

// ---------------------------------------------------------------------------
// list
// ---------------------------------------------------------------------------

export interface ListOptions {
  status?: string;
  all?: boolean;
  json?: boolean;
}

/** `engkit project list`: projects and the focus summary. */
export async function runProjectList(options: ListOptions, deps: ProjectDeps = {}): Promise<number> {
  const api = client(deps);
  const now = (deps.now ?? (() => new Date()))();
  const status = options.status !== undefined ? parseStatus(options.status) : undefined;
  const [projects, overview] = await Promise.all([
    api.projects({ ...(status ? { status } : {}), ...(options.all ? { includeArchived: true } : {}) }),
    api.overview(),
  ]);

  if (options.json) {
    console.log(
      JSON.stringify(
        {
          projects: projects.map((p) => ({ id: p.id, slug: p.slug, name: p.name, status: p.status, updatedAt: p.updatedAt })),
          wip: overview.wip,
          stale: overview.stale,
        },
        null,
        2
      )
    );
    return 0;
  }

  if (projects.length === 0) {
    console.log("No projects.");
  } else {
    // what needs attention first
    const order = new Map<Status, number>([["en_progreso", 0], ["pausado", 1], ["idea", 2], ["lanzado", 3], ["archivado", 4]]);
    const sorted = [...projects].sort((a, b) => (order.get(a.status)! - order.get(b.status)!) || a.name.localeCompare(b.name));
    const slugWidth = Math.max(...sorted.map((p) => p.slug.length));
    const statusWidth = Math.max(...sorted.map((p) => STATUS_LABEL[p.status].length));
    for (const p of sorted) {
      console.log(`${p.slug.padEnd(slugWidth)}  ${STATUS_LABEL[p.status].padEnd(statusWidth)}  ${p.name}  (${daysAgo(p.updatedAt, now)})`);
    }
  }

  const { count, limit, over } = overview.wip;
  console.log("");
  console.log(`In progress: ${count}/${limit}${over ? ` — ${count - limit} over the limit: pause one before starting another.` : ""}`);
  if (overview.stale.length > 0) {
    console.log(
      `No activity for ${overview.staleDays}+ days: ${overview.stale.map((s) => `${s.name} (${Math.floor(s.daysSinceActivity)} d)`).join(", ")}`
    );
  }
  return 0;
}

// ---------------------------------------------------------------------------
// log
// ---------------------------------------------------------------------------

export interface LogOptions {
  project?: string;
  kind?: string;
}

/** `engkit project log <message>`: a journal entry from the terminal (source "cli"). */
export async function runProjectLog(words: string[], options: LogOptions, deps: ProjectDeps = {}): Promise<number> {
  const message = words.join(" ").trim();
  if (!message) throw new UsageError('Write the entry: engkit project log "Deployed the API to Railway".');
  if (message.length > 10_000) throw new UsageError("The entry is longer than 10,000 characters.");
  const kind = options.kind !== undefined ? parseKind(options.kind) : "avance";

  const api = client(deps);
  const project = resolveProject(await api.projects({ includeArchived: true }), options.project, deps.cwd ?? process.cwd());
  await api.addLog(project.id, { kind, bodyMd: message });
  console.log(`Logged to ${project.name} (${KIND_LABEL[kind]}).`);
  return 0;
}

// ---------------------------------------------------------------------------
// status
// ---------------------------------------------------------------------------

export interface StatusOptions {
  project?: string;
  json?: boolean;
}

/** `engkit project status`: where a project stands: milestones, activity, last entries. */
export async function runProjectStatus(options: StatusOptions, deps: ProjectDeps = {}): Promise<number> {
  const api = client(deps);
  const now = (deps.now ?? (() => new Date()))();
  const summary = resolveProject(await api.projects({ includeArchived: true }), options.project, deps.cwd ?? process.cwd());
  const [project, metrics] = await Promise.all([api.project(summary.id), api.metrics(summary.id)]);

  if (options.json) {
    console.log(
      JSON.stringify(
        {
          id: project.id,
          slug: project.slug,
          name: project.name,
          status: project.status,
          milestones: project.milestones,
          metrics,
        },
        null,
        2
      )
    );
    return 0;
  }

  console.log(`${project.name}  [${STATUS_LABEL[project.status]}]`);
  if (project.summary) console.log(project.summary);
  const activity = metrics.daysSinceActivity < 1 ? "today" : `${Math.floor(metrics.daysSinceActivity)} days ago`;
  console.log(`Last activity: ${activity}${metrics.stale ? " — stale" : ""}`);
  const thisWeek = metrics.logs.perWeek.at(-1)?.count ?? 0;
  console.log(`Journal: ${metrics.logs.total} entries, ${thisWeek} this week`);

  console.log("");
  if (project.milestones.length === 0) {
    console.log('Milestones: none. Define what "done" means in the app.');
  } else {
    const { done, total, overdue } = metrics.milestones;
    console.log(`Milestones: ${done}/${total}${overdue ? `, ${overdue} overdue` : ""}`);
    const today = now.toISOString().slice(0, 10);
    for (const m of project.milestones) {
      const late = !m.doneAt && m.dueDate !== null && m.dueDate < today;
      const due = m.dueDate ? `  (${late ? "overdue " : "due "}${m.dueDate})` : "";
      console.log(`  [${m.doneAt ? "x" : " "}] ${m.title}${due}`);
    }
  }

  if (project.logs.length > 0) {
    console.log("");
    console.log("Latest entries:");
    for (const l of project.logs.slice(0, 3)) {
      const first = l.bodyMd.split("\n")[0]!;
      console.log(`  ${l.createdAt.slice(0, 10)}  ${KIND_LABEL[l.kind].padEnd(8)}  ${first.length > 80 ? `${first.slice(0, 77)}...` : first}`);
    }
  }
  return 0;
}

// ---------------------------------------------------------------------------
// done
// ---------------------------------------------------------------------------

export interface DoneOptions {
  project?: string;
  reopen?: boolean;
}

/** `engkit project done <milestone>`: ticks (or reopens) a milestone matched by its title. Exit 1 when none or several match. */
export async function runProjectDone(words: string[], options: DoneOptions, deps: ProjectDeps = {}): Promise<number> {
  const wanted = words.join(" ").trim().toLowerCase();
  if (!wanted) throw new UsageError('Name the milestone: engkit project done "deploy".');
  const api = client(deps);
  const summary: ProjectSummary = resolveProject(await api.projects({ includeArchived: true }), options.project, deps.cwd ?? process.cwd());
  const project = await api.project(summary.id);

  const candidates = project.milestones.filter((m) => (options.reopen ? m.doneAt !== null : m.doneAt === null));
  const exact = candidates.filter((m) => m.title.toLowerCase() === wanted);
  const matches = exact.length > 0 ? exact : candidates.filter((m) => m.title.toLowerCase().includes(wanted));
  if (matches.length === 0) {
    const state = options.reopen ? "done" : "open";
    throw new NegativeError(`No ${state} milestone of ${project.name} matches "${words.join(" ")}". See "engkit project status".`);
  }
  if (matches.length > 1) {
    throw new NegativeError(`"${words.join(" ")}" matches ${matches.length} milestones: ${matches.map((m) => `"${m.title}"`).join(", ")}. Be more specific.`);
  }

  const milestone = matches[0]!;
  await api.setMilestoneDone(project.id, milestone.id, !options.reopen);
  const done = project.milestones.filter((m) => m.doneAt !== null).length + (options.reopen ? -1 : 1);
  console.log(`${options.reopen ? "Reopened" : "Done"}: ${milestone.title}  (${done}/${project.milestones.length} in ${project.name})`);
  return 0;
}

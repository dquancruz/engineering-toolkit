import { NegativeError, UsageError } from "../errors.js";
import type { Credentials } from "./credentials.js";

export const LOG_KINDS = ["avance", "decision", "bloqueo", "idea"] as const;
export type LogKind = (typeof LOG_KINDS)[number];
export const STATUSES = ["idea", "en_progreso", "pausado", "lanzado", "archivado"] as const;
export type Status = (typeof STATUSES)[number];

/** The fields engkit reads. The API returns more. */
export interface ProjectSummary {
  id: string;
  slug: string;
  name: string;
  status: Status;
  summary: string | null;
  updatedAt: string;
  links: { kind: string; url: string }[];
}

export interface ProjectDetail extends ProjectSummary {
  milestones: { id: string; title: string; dueDate: string | null; doneAt: string | null }[];
  logs: { kind: LogKind; bodyMd: string; createdAt: string; source: string }[];
  githubRepos: { owner: string; repo: string }[];
}

export interface ProjectMetrics {
  daysSinceActivity: number;
  stale: boolean;
  milestones: { total: number; done: number; overdue: number };
  logs: { total: number; perWeek: { count: number }[] };
}

export interface Overview {
  wip: { count: number; limit: number; over: boolean };
  stale: { name: string; daysSinceActivity: number }[];
  staleDays: number;
}

export interface Me {
  name: string;
  email: string;
}

export type Fetch = typeof fetch;

/** A small client for /api/v1. Errors are UsageError (fix the setup) or NegativeError (the API said no). */
export function createClient(credentials: Credentials, doFetch: Fetch = fetch) {
  async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await doFetch(`${credentials.url}/api/v1${path}`, {
        method,
        headers: {
          authorization: `Bearer ${credentials.token}`,
          accept: "application/json",
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (e) {
      const reason = e instanceof Error && e.name === "TimeoutError" ? "it did not answer in 15 s" : "it could not be reached";
      throw new UsageError(`Project Tracker at ${credentials.url}: ${reason}. Check the URL and your connection.`);
    }
    const text = await res.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      // not JSON: a proxy page or similar
    }
    if (res.status === 401) {
      throw new UsageError('The token was rejected (wrong or revoked). Create a new one in Profile → API tokens and run "engkit project login".');
    }
    if (!res.ok) {
      const message = typeof (data as { error?: unknown })?.error === "string" ? (data as { error: string }).error : `HTTP ${res.status}`;
      throw new NegativeError(`Project Tracker: ${message}`);
    }
    return data as T;
  }

  return {
    me: () => request<Me>("GET", "/me"),
    projects: (query: { status?: Status; includeArchived?: boolean } = {}) => {
      const params = new URLSearchParams();
      if (query.status) params.set("status", query.status);
      if (query.includeArchived) params.set("includeArchived", "true");
      const qs = params.toString();
      return request<ProjectSummary[]>("GET", `/projects${qs ? `?${qs}` : ""}`);
    },
    project: (id: string) => request<ProjectDetail>("GET", `/projects/${encodeURIComponent(id)}`),
    metrics: (id: string) => request<ProjectMetrics>("GET", `/projects/${encodeURIComponent(id)}/metrics`),
    overview: () => request<Overview>("GET", "/metrics"),
    addLog: (id: string, entry: { kind: LogKind; bodyMd: string }) =>
      request<{ id: string; createdAt: string }>("POST", `/projects/${encodeURIComponent(id)}/logs`, { ...entry, source: "cli" }),
    setMilestoneDone: (id: string, milestoneId: string, done: boolean) =>
      request<{ id: string; title: string }>("PATCH", `/projects/${encodeURIComponent(id)}/milestones/${encodeURIComponent(milestoneId)}`, { done }),
  };
}

export type ProjectTrackerClient = ReturnType<typeof createClient>;

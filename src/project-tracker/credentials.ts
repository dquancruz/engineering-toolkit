import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { UsageError } from "../errors.js";

/**
 * Where and how engkit finds the Project Tracker API.
 *
 * PROJECT_TRACKER_URL and PROJECT_TRACKER_TOKEN win over the file, so CI or a script can use its own
 * token. The file lives outside any repository and is written readable by its owner only.
 */
export interface Credentials {
  url: string;
  token: string;
  source: "env" | "file";
}

export const ENV_URL = "PROJECT_TRACKER_URL";
export const ENV_TOKEN = "PROJECT_TRACKER_TOKEN";

export interface CredentialsDeps {
  env?: NodeJS.ProcessEnv;
  home?: string;
}

export function credentialsFile(deps: CredentialsDeps = {}): string {
  const env = deps.env ?? process.env;
  const base = env["XDG_CONFIG_HOME"]?.trim() || path.join(deps.home ?? os.homedir(), ".config");
  return path.join(base, "engkit", "project-tracker.json");
}

/** The API base URL without a trailing slash. Only https, except for localhost while developing. */
export function normalizeUrl(input: string): string {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    throw new UsageError(`"${input}" is not a URL. Example: https://my-api.up.railway.app`);
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(local && url.protocol === "http:")) {
    throw new UsageError("The Project Tracker URL must use https (http only for localhost): the token travels in it.");
  }
  return url.origin + url.pathname.replace(/\/+$/, "");
}

export function isTokenShape(token: string): boolean {
  return /^pt_[A-Za-z0-9_-]{20,}$/.test(token);
}

export function loadCredentials(deps: CredentialsDeps = {}): Credentials | null {
  const env = deps.env ?? process.env;
  const envUrl = env[ENV_URL]?.trim();
  const envToken = env[ENV_TOKEN]?.trim();
  if (envUrl && envToken) return { url: normalizeUrl(envUrl), token: envToken, source: "env" };

  const file = credentialsFile(deps);
  if (!fs.existsSync(file)) return null;
  let data: unknown;
  try {
    data = JSON.parse(fs.readFileSync(file, "utf-8"));
  } catch {
    throw new UsageError(`${file} is not valid JSON. Run "engkit project login" again.`);
  }
  const { url, token } = (data ?? {}) as { url?: unknown; token?: unknown };
  if (typeof url !== "string" || typeof token !== "string") {
    throw new UsageError(`${file} has no url or token. Run "engkit project login" again.`);
  }
  // A variable set alone overrides only its half.
  return { url: normalizeUrl(envUrl || url), token: envToken || token, source: "file" };
}

export function requireCredentials(deps: CredentialsDeps = {}): Credentials {
  const credentials = loadCredentials(deps);
  if (!credentials) {
    throw new UsageError(
      `Not logged in to Project Tracker. Run "engkit project login --url <api-url>" or set ${ENV_URL} and ${ENV_TOKEN}.`
    );
  }
  return credentials;
}

export function saveCredentials(url: string, token: string, deps: CredentialsDeps = {}): string {
  const file = credentialsFile(deps);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  // mode applies only when the file is created; chmod covers an existing one
  fs.writeFileSync(file, JSON.stringify({ url, token }, null, 2) + "\n", { mode: 0o600 });
  fs.chmodSync(file, 0o600);
  return file;
}

/** Returns true when there was a file to delete. */
export function removeCredentials(deps: CredentialsDeps = {}): boolean {
  const file = credentialsFile(deps);
  if (!fs.existsSync(file)) return false;
  fs.rmSync(file);
  return true;
}

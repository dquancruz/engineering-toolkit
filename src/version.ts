import { readFileSync } from "node:fs";

/** The version of engkit, from its package.json. */
export function readVersion(): string {
  const pkg = new URL("../package.json", import.meta.url);
  return (JSON.parse(readFileSync(pkg, "utf-8")) as { version: string }).version;
}

import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { openapi, jsonResponse, request, specFile } from "./helpers.js";

const cli = fileURLToPath(new URL("../../dist/cli.js", import.meta.url));

describe("engkit mock (compiled)", () => {
  it("starts on a free port, answers and stops", async () => {
    const file = specFile(openapi({ "/health": { get: jsonResponse({ example: { ok: true } }) } }));
    const child = spawn(process.execPath, [cli, "mock", file, "--port", "0"], { stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    const exit = new Promise<number | null>((resolve) => child.once("exit", resolve));
    try {
      const url = await new Promise<string>((resolve, reject) => {
        child.stdout.on("data", (chunk: Buffer) => {
          output += chunk.toString();
          const found = /listening on (http:\/\/127\.0\.0\.1:\d+)/.exec(output);
          if (found) resolve(found[1]!);
        });
        child.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
        child.once("exit", () => reject(new Error(`the server did not start: ${output}`)));
      });
      const answer = await request(`${url}/health`);
      expect([answer.status, answer.json]).toEqual([200, { ok: true }]);
      await expect.poll(() => output).toMatch(/GET \/health 200 \d+ms/);
      child.kill("SIGINT");
      // Windows has no signals: the process is simply ended
      expect(await exit).toBe(process.platform === "win32" ? null : 0);
    } finally {
      child.kill("SIGKILL");
    }
  }, 30_000);

  it("exits 2 when it cannot start", async () => {
    const child = spawn(process.execPath, [cli, "mock", "does-not-exist.yaml"], { stdio: "ignore" });
    expect(await new Promise((resolve) => child.once("exit", resolve))).toBe(2);
  }, 30_000);
});

import { configDefaults, defineConfig } from "vitest/config";

// Date formatting in the Jira reports depends on the local time zone.
// Forked test workers inherit this value.
process.env["TZ"] = "UTC";

export default defineConfig({
  test: {
    globalSetup: ["test/global-setup.ts"],
    // no test may call the real API
    setupFiles: ["test/no-network.ts"],
    pool: "forks",
    // starting git and node is several times slower on Windows runners
    ...(process.platform === "win32" ? { testTimeout: 30_000, hookTimeout: 30_000 } : {}),
    // the web app is a separate package with its own dependencies and tests
    exclude: [...configDefaults.exclude, "web/**"],
  },
});

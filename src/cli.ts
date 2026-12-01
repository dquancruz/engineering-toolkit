#!/usr/bin/env node
import { handleFailure } from "./errors.js";
import { createProgram, readVersion } from "./program.js";

const fail = (e: unknown) => handleFailure(e, readVersion());

// anything thrown outside the command itself ends the same way
for (const event of ["uncaughtException", "unhandledRejection"] as const) {
  process.on(event, (e: unknown) => process.exit(fail(e)));
}

try {
  await createProgram().parseAsync(process.argv);
} catch (e) {
  process.exitCode = fail(e);
}

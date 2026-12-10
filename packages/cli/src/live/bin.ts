#!/usr/bin/env node
import { stackTsOxlintPlugins } from "@trellis/stack-ts/live/plugins";
import { Effect, FileSystem, Result } from "effect";
import { commands } from "../commands.js";
import { runCli } from "../registry.js";
import { parseBase } from "./base-flag.js";
import { connectGitHub } from "./code-host.js";
import { liveGate } from "./gate.js";
import { nodeFileSystem } from "./fs.js";

const argv = process.argv.slice(2);
const base = await Effect.runPromise(Effect.result(parseBase(argv)));

if (Result.isFailure(base)) {
  process.stderr.write(`${base.failure.message}\n`);
  process.exitCode = 2;
} else {
  const output = await Effect.runPromise(
    runCli(commands, argv, {
      cwd: process.cwd(),
      connect: connectGitHub(process.cwd()),
      plugins: stackTsOxlintPlugins,
      gate: liveGate(process.cwd(), base.success),
    }).pipe(Effect.provideService(FileSystem.FileSystem, nodeFileSystem)),
  );

  process.stdout.write(output.stdout);

  process.stderr.write(output.stderr);

  process.exitCode = output.exitCode;
}

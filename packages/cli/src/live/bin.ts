#!/usr/bin/env node
import { stackTsOxlintPlugins } from "@trellis/stack-ts/live/plugins";
import { Effect, FileSystem, Option, Schema } from "effect";
import { parseArgv } from "../args.js";
import { commands } from "../commands.js";
import { runCli } from "../registry.js";
import { connectGitHub } from "./code-host.js";
import { liveGate } from "./gate.js";
import { nodeFileSystem } from "./fs.js";

const baseOf = (argv: ReadonlyArray<string>): Option.Option<string> => {
  const base = Schema.decodeUnknownOption(Schema.NonEmptyString)(parseArgv(argv).flags["base"]);

  return base;
};

const output = await Effect.runPromise(
  runCli(commands, process.argv.slice(2), {
    cwd: process.cwd(),
    connect: connectGitHub(process.cwd()),
    plugins: stackTsOxlintPlugins,
    gate: liveGate(process.cwd(), baseOf(process.argv.slice(2))),
  }).pipe(Effect.provideService(FileSystem.FileSystem, nodeFileSystem)),
);

process.stdout.write(output.stdout);

process.stderr.write(output.stderr);

process.exitCode = output.exitCode;

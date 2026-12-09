import { execFile } from "node:child_process";
import { unmeasuredDigest } from "@trellis/gate";
import { liveToolRunner } from "@trellis/gate/live/tool-runner";
import { sha256 } from "@trellis/schema";
import { Effect, FileSystem, Option } from "effect";
import { HostLookup, parseRemote } from "../github-access.js";
import { ConfigError, type GateFacts, type GateWiring } from "../registry.js";
import { nodeHostLookup } from "./host-lookup.js";

const git = (cwd: string, args: ReadonlyArray<string>) =>
  Effect.promise(
    () =>
      new Promise<string>((resolve) => {
        execFile("git", [...args], { cwd, timeout: 10_000 }, (error, stdout) => {
          resolve(error === null ? stdout.trim() : "");
        });
      }),
  );

const digestOf = (cwd: string, file: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const text = yield* Effect.option(fs.readFileString(`${cwd}/${file}`));

    return Option.match(text, { onNone: () => unmeasuredDigest, onSome: sha256 });
  });

const repoOf = (cwd: string) =>
  Effect.gen(function* () {
    const lookup = yield* HostLookup;
    const origin = yield* lookup.originUrl(cwd);
    const parsed = Option.flatMap(origin, parseRemote);

    return Option.match(parsed, {
      onNone: () => "unknown/unknown",
      onSome: (repo) => `${repo.owner}/${repo.name}`,
    });
  }).pipe(Effect.provide(nodeHostLookup));

const factsOf = (cwd: string): GateWiring["facts"] =>
  Effect.gen(function* () {
    const commit = yield* git(cwd, ["rev-parse", "HEAD"]);

    if (!/^[0-9a-f]{40}$/.test(commit)) {
      return yield* new ConfigError({ message: "trellis gate: not a git checkout with a commit." });
    }

    const facts: GateFacts = {
      subject: { repo: yield* repoOf(cwd), commit },
      inputs: {
        image: unmeasuredDigest,
        lockfile: yield* digestOf(cwd, "pnpm-lock.yaml"),
        configDigest: yield* digestOf(cwd, ".trellis/trellis.yaml"),
        specDigest: unmeasuredDigest,
        constitutionDigest: yield* digestOf(cwd, ".trellis/constitution.yaml"),
      },
      issuedAt: new Date().toISOString(),
    };

    return facts;
  });

/** The live gate wiring: no stages until M3-02, project facts from git and the working tree. */
export const liveGate = (cwd: string): GateWiring => ({
  stages: [],
  tools: liveToolRunner,
  facts: factsOf(cwd),
});

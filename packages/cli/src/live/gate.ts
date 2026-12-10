import { execFile } from "node:child_process";
import {
  buildStage,
  classifyStage,
  stackRulesStage,
  staticStage,
  unitStage,
  unmeasuredDigest,
} from "@trellis/gate";
import { SigstoreSigner } from "@trellis/certificate/live/sigstore-signer";
import { gitOriginOf } from "@trellis/gate/live/provenance-origin";
import { liveToolRunner } from "@trellis/gate/live/tool-runner";
import { sha256 } from "@trellis/schema";
import { stackTsOxlintPlugins } from "@trellis/stack-ts/live/plugins";
import { Effect, FileSystem, Option } from "effect";
import { HostLookup, parseRemote } from "../github-access.js";
import { ConfigError, type GateFacts, type GateWiring } from "../registry.js";
import { gitDiffSource } from "./git-diff.js";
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

const packageDirs: ReadonlyArray<string> = [
  "packages/certificate",
  "packages/cli",
  "packages/core",
  "packages/diff",
  "packages/drift",
  "packages/drive",
  "packages/dst",
  "packages/evals",
  "packages/evidence",
  "packages/features",
  "packages/gate",
  "packages/github",
  "packages/ledger",
  "packages/orchestrator",
  "packages/rules",
  "packages/schema",
  "packages/spec",
  "packages/stack-ts",
  "apps/control-plane",
  "apps/github-app",
  "packs/spec-accounts-roles",
  "packs/spec-file-storage",
  "packs/spec-ledger",
  "packs/stack-ts-v1",
  "tooling/dep-checks",
  "tooling/gen",
  "tooling/lint-checks",
  "tooling/repo-checks",
];

const testProjects: ReadonlyArray<string> = [
  "certificate",
  "cli",
  "core",
  "dst",
  "gate",
  "github",
  "rules",
  "schema",
  "stack-ts",
].map((name) => `packages/${name}/test/tsconfig.json`);

const lintProjects = packageDirs.map((dir) => ({
  dir,
  paths: ["src", ...(testProjects.includes(`${dir}/test/tsconfig.json`) ? ["test"] : [])],
}));

const staticOptionsOf = (cwd: string) => ({
  root: cwd,
  tsconfigs: [...packageDirs.map((dir) => `${dir}/tsconfig.json`), ...testProjects].toSorted(),
  lintProjects,
  depcruiseConfig: ".dependency-cruiser.cjs",
  depcruisePaths: [
    "packages/*/src",
    "packages/*/test",
    "apps/*/src",
    "packs/*/src",
    "tooling/*/src",
  ],
});

/** The live gate wiring: `classify` (against `base`), `static`, `stack-rules`, `unit` and `build` on this project; facts from git and the tree. */
export const liveGate = (cwd: string, base: Option.Option<string> = Option.none()): GateWiring => {
  const wiring: GateWiring = {
    stages: [
      classifyStage({ root: cwd, source: gitDiffSource(cwd), base }),
      staticStage(staticOptionsOf(cwd)),
      stackRulesStage({ root: cwd, plugins: stackTsOxlintPlugins }),
      unitStage(cwd, undefined, (dir) => gitOriginOf(cwd, dir)),
      buildStage(cwd),
    ],
    tools: liveToolRunner,
    facts: factsOf(cwd),
  };

  return process.env["ACTIONS_ID_TOKEN_REQUEST_URL"] === undefined
    ? wiring
    : { ...wiring, signer: SigstoreSigner };
};

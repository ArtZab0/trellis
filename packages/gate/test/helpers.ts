import { Effect, FileSystem, Layer, Option } from "effect";
import type { GateRun, Stage, StageResult } from "../src/index.js";
import { runGate } from "../src/index.js";

export const fsLayer = Layer.succeed(FileSystem.FileSystem, FileSystem.makeNoop({}));

const digest = (char: string) => `sha256:${char.repeat(64)}`;

export const baseRun = (stages: ReadonlyArray<Stage>, seed = 0): GateRun => ({
  stages,
  only: Option.none(),
  seed,
  subject: { repo: "example/repo", commit: "a".repeat(40) },
  inputs: {
    image: digest("1"),
    lockfile: digest("2"),
    configDigest: digest("3"),
    specDigest: digest("4"),
    constitutionDigest: digest("5"),
  },
  issuedAt: "2026-12-09T00:00:00.000Z",
});

export const execute = (run: GateRun) =>
  Effect.runPromise(runGate(run).pipe(Effect.provide(fsLayer)));

export const stageOf = (
  name: Stage["name"],
  result: StageResult = { verdict: "pass", summary: {} },
  pause = 0,
): Stage => ({
  name,
  inputs: () => Effect.succeed([]),
  run: () =>
    Effect.gen(function* () {
      for (let turn = 0; turn < pause; turn += 1) yield* Effect.yieldNow;

      return result;
    }),
});

export const failing = (what: string, count = 1): StageResult => ({
  verdict: "fail",
  summary: {},
  what,
  findings: Array.from({ length: count }, (_, index) => ({ message: `finding ${String(index)}` })),
  repro: { inputs: {} },
});

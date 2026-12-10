import { loadProject, type Tier, tierOf } from "@trellis/core";
import { sha256 } from "@trellis/schema";
import { Effect, Option, Result } from "effect";
import { type DiffSourceShape } from "../diff.js";
import { detectSignals } from "../signals/index.js";
import type { Stage } from "../stage.js";
import { cleanMessage, finish } from "./findings.js";
import { readOrMarker } from "./input-digests.js";

/** What the `classify` stage reads. */
export interface ClassifyOptions {
  /** The project directory; it holds `.trellis/`. */
  readonly root: string;
  /** Where the PR diff comes from. */
  readonly source: DiffSourceShape;
  /** The base ref; `none` means the merge base with `origin/main`. */
  readonly base: Option.Option<string>;
}

const higher = (a: Tier, b: Tier): Tier => (b > a ? b : a);

const problem = (root: string, rule: string, message: string) =>
  finish(root, "classify", [{ message: cleanMessage(root, message), rule }], {});

const diffDigests = (options: ClassifyOptions) =>
  Effect.gen(function* () {
    const revisions = yield* Effect.result(options.source.revisions(options.base));
    const diff = yield* Effect.result(options.source.diff(options.base));

    const resolved = Result.match(revisions, {
      onFailure: (error) => `unresolved:${error.detail}`,
      onSuccess: (one) => `${one.base}..${one.head}`,
    });

    const content = Result.match(diff, {
      onFailure: (error) => `unreadable:${error.detail}`,
      onSuccess: (files) =>
        JSON.stringify(
          files.map((file) => [
            file.path,
            file.change,
            Option.getOrNull(file.baseText),
            Option.getOrNull(file.headText),
          ]),
        ),
    });

    return [resolved, content];
  });

/**
 * The `classify` stage (GATE-04): the PR's tier is the highest of `tierOf` over the changed
 * paths and the tier each diff-intent signal raises it to. Signals only raise it. The stage passes
 * whenever it can read the project and the diff; summary `{tier, reasons}`, reasons joined by "; ".
 */
export const classifyStage = (options: ClassifyOptions): Stage => ({
  name: "classify",
  inputs: () =>
    Effect.gen(function* () {
      const constitution = yield* readOrMarker(`${options.root}/.trellis/constitution.yaml`);
      const config = yield* readOrMarker(`${options.root}/.trellis/trellis.yaml`);

      const tail = yield* diffDigests(options);

      return [
        constitution,
        config,
        Option.getOrElse(options.base, () => "origin/main"),
        ...tail,
      ].map(sha256);
    }),
  run: () =>
    Effect.gen(function* () {
      const root = options.root;
      const project = yield* Effect.result(loadProject(root));

      if (Result.isFailure(project)) {
        return yield* problem(
          root,
          "project-unreadable",
          "the project's contract files do not load",
        );
      }

      const diff = yield* Effect.result(options.source.diff(options.base));

      if (Result.isFailure(diff)) {
        return yield* problem(root, "diff-unreadable", diff.failure.detail);
      }

      const { constitution, features, config } = project.success;
      const files = diff.success;

      const base = tierOf(
        files.map((file) => file.path),
        constitution,
        features,
      );

      const signals = detectSignals(files, { maxPrLines: config.gate.thresholds.maxPrLines });
      const tier = signals.reduce<Tier>((top, one) => higher(top, one.tier), base);

      return yield* finish(root, "classify", [], {
        tier,
        reasons: signals.length === 0 ? "none" : signals.map((one) => one.reason).join("; "),
      });
    }),
});

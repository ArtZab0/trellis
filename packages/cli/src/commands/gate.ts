import { runGate, stagesRan, type GateRun } from "@trellis/gate";
import { GateReport, StageName } from "@trellis/schema";
import { Effect, Option, Schema } from "effect";
import { certify } from "./gate-certify.js";
import { ConfigError, defineCommand, UsageError, type Context, type Report } from "../registry.js";

const Args = Schema.Struct({
  stage: Schema.optionalKey(StageName),
  seed: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^\d+$/))),
  base: Schema.optionalKey(Schema.String),
  certify: Schema.optionalKey(Schema.Boolean),
});

const config = (message: string) => new ConfigError({ message });

const maxSeed = 4294967295;

const parseSeed = (text: string | undefined): Effect.Effect<number, UsageError> => {
  const seed = Number(text ?? "0");

  return Number.isInteger(seed) && seed >= 0 && seed <= maxSeed
    ? Effect.succeed(seed)
    : Effect.fail(
        new UsageError({
          message: `trellis gate: --seed must be an integer from 0 to ${String(maxSeed)}`,
        }),
      );
};

const failedStages = (report: GateReport): ReadonlyArray<string> =>
  Object.entries(report.results).flatMap(([name, entry]) =>
    entry.verdict === "fail" ? [name] : [],
  );

const ranCount = (report: GateReport): number =>
  Object.values(report.results).filter((entry) => entry.verdict !== "skipped").length;

const findingLine = (finding: GateReport["failures"][number]["findings"][number]): string => {
  const place = finding.file === undefined ? "" : `${finding.file}:${String(finding.line ?? 1)} `;

  return `  - ${place}${finding.message}`;
};

const text = (report: GateReport, seed: number): string => {
  const [first] = report.failures;
  const ran = String(ranCount(report));

  if (first === undefined) return `gate: ${ran} stage(s) passed (seed ${String(seed)})`;
  const failed = failedStages(report);

  return [
    `gate: ${String(failed.length)} of ${ran} stage(s) failed (seed ${String(seed)}): ${failed.join(", ")}`,
    `first failing stage: ${first.stage}`,
    `  ${first.what}`,
    ...first.findings.map(findingLine),
    ...(first.truncated > 0 ? [`  (${String(first.truncated)} more finding(s) not shown)`] : []),
    `rerun: ${first.rerun}`,
  ].join("\n");
};

const toJson = (report: GateReport) =>
  Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Json))(JSON.stringify(report)).pipe(
    Effect.mapError((error) => config(error.message)),
  );

const noStage = (context: Context, stage: string | undefined): ConfigError =>
  config(
    context.gate?.stages.length === 0
      ? "trellis gate: no stages in pipeline"
      : `trellis gate: no stage ran (--stage ${stage ?? ""} is not in the pipeline)`,
  );

const gate = (args: typeof Args.Type, context: Context) =>
  Effect.gen(function* () {
    const wiring = context.gate;

    if (wiring === undefined) return yield* config("trellis gate: no gate pipeline is wired.");

    if (args.certify === true && args.stage !== undefined) {
      return yield* new UsageError({
        message:
          "trellis gate: --certify cannot be combined with --stage (a --stage run never issues a certificate, ADR-0020)",
      });
    }

    const seed = yield* parseSeed(args.seed);
    const facts = yield* wiring.facts;

    const run: GateRun = {
      stages: wiring.stages,
      only: Option.fromUndefinedOr(args.stage),
      seed,
      ...facts,
    };

    const report = yield* runGate(run).pipe(
      Effect.provide(wiring.tools),
      Effect.mapError((error) => config(error.message)),
    );

    if (!stagesRan(report)) return yield* noStage(context, args.stage);
    const json = yield* toJson(report);
    const ok = report.failures.length === 0 && failedStages(report).length === 0;

    const extra =
      ok && args.certify === true ? yield* certify(report, context.cwd, wiring.signer) : [];

    return { ok, text: [text(report, seed), ...extra].join("\n"), json } satisfies Report;
  });

const defectMessage = (cause: unknown): string => {
  const message = cause instanceof Error ? cause.message : String(cause);

  return `trellis gate: the gate crashed: ${message.split("\n")[0] ?? ""}`.slice(0, 300);
};

/**
 * `trellis gate [--stage <name>] [--seed <n>] [--base <ref>] [--certify]`: runs the pipeline's stages under the gate's
 * deterministic services (`--base` is the ref `classify` diffs against, default the merge base with origin/main) and reports every failing stage with the exact command to rerun it. With
 * `--json` the answer is the `GateReport`. Exit 2 when no stage ran. `--certify` (full runs only) writes `certificate.json` after a pass, and `certificate.sigstore.json` when the wiring has a signer.
 */
export const gateCommand = defineCommand({
  name: "gate",
  summary:
    "Run the gate stages (--stage <name> --seed <n> --base <ref>); exit 1 when a stage fails",
  args: Args,
  run: (args, context) =>
    gate(args, context).pipe(
      Effect.catchDefect((defect) => Effect.fail(config(defectMessage(defect)))),
    ),
});

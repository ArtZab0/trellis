import { type Drift, desiredSettings, findDrift } from "@trellis/github";
import { Effect, Schema } from "effect";
import { openProject } from "../open-project.js";
import { ConfigError, defineCommand, type Report } from "../registry.js";

const Args = Schema.Struct({
  repo: Schema.optionalKey(Schema.String),
});

const line = (d: Drift): string =>
  `${d.kind.padEnd(16)}${d.subject}: ${d.detail} (${d.fixable ? "trellis github sync can fix" : "needs a human"})`;

const report = (drift: ReadonlyArray<Drift>): Report => ({
  ok: drift.length === 0,
  text:
    drift.length === 0
      ? "No drift: GitHub matches the project."
      : [...drift.map(line), "", `${String(drift.length)} drifted settings.`].join("\n"),
  json: {
    drift: drift.map(({ kind, subject, detail, fixable }) => ({ kind, subject, detail, fixable })),
  },
});

/** `trellis doctor`: compares the project's GitHub settings with the repo's; exit 1 on drift. */
export const doctorCommand = defineCommand({
  name: "doctor",
  summary: "Report GitHub settings that differ from the project (--repo owner/name)",
  args: Args,
  run: (args, context) =>
    Effect.gen(function* () {
      const { project, host } = yield* openProject(context, args.repo);

      const drift = yield* findDrift(
        host,
        desiredSettings(project.constitution, project.features),
      ).pipe(Effect.mapError((e) => new ConfigError({ message: `GitHub: ${e.message}` })));

      return report(drift);
    }),
});

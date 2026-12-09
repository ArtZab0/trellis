import { type Applied, applySettings, desiredSettings, findDrift } from "@trellis/github";
import { Effect, Schema } from "effect";
import { openProject } from "../open-project.js";
import { ConfigError, defineCommand, type Report } from "../registry.js";

const Args = Schema.Struct({
  repo: Schema.optionalKey(Schema.String),
});

const report = (
  applied: ReadonlyArray<Applied>,
  left: ReadonlyArray<{ kind: string; subject: string; detail: string }>,
): Report => ({
  ok: left.length === 0,
  text: [
    ...(applied.length === 0
      ? ["Nothing to change: GitHub already matches the project."]
      : applied.map((a) => `${a.change.padEnd(9)}${a.subject}`)),
    ...left.map((d) => `warning: ${d.kind} ${d.subject}: ${d.detail} (needs a human)`),
  ].join("\n"),
  json: {
    applied: applied.map(({ subject, change }) => ({ subject, change })),
    unfixable: left.map(({ kind, subject, detail }) => ({ kind, subject, detail })),
  },
});

/** `trellis github sync`: makes GitHub match the project; exit 1 if only a human can fix what is left. */
export const githubSyncCommand = defineCommand({
  name: "github sync",
  summary: "Apply the project's GitHub settings (--repo owner/name)",
  args: Args,
  run: (args, context) =>
    Effect.gen(function* () {
      const { project, host } = yield* openProject(context, args.repo);
      const want = desiredSettings(project.constitution, project.features);
      const applied = yield* applySettings(host, want);
      const drift = yield* findDrift(host, want);

      return report(
        applied,
        drift.filter((d) => !d.fixable),
      );
    }).pipe(
      Effect.mapError((e) =>
        e._tag === "CodeHostError" ? new ConfigError({ message: `GitHub: ${e.message}` }) : e,
      ),
    ),
});

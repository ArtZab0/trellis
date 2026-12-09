import { Option, Schema } from "effect";
import type { Finding } from "@trellis/schema";
import { cleanMessage, type Parsed, relativeTo } from "./findings.js";

const positioned = /^(.+?)\((\d+),\d+\): (?:error|warning) (TS\d+): (.*)$/g;
const global = /^(?:error|warning) (TS\d+): (.*)$/g;

const tscLine = (root: string, line: string): ReadonlyArray<Finding> => {
  const [at] = line.matchAll(positioned);

  if (at !== undefined) {
    return [
      {
        message: cleanMessage(root, at[4] ?? ""),
        file: relativeTo(root, at[1] ?? ""),
        line: Math.max(1, Number(at[2])),
        rule: at[3] ?? "TS",
      },
    ];
  }

  const [bare] = line.matchAll(global);

  return bare === undefined
    ? []
    : [{ message: cleanMessage(root, bare[2] ?? ""), rule: bare[1] ?? "TS" }];
};

/** Parses `tsc --pretty false` output. Continuation lines (indented) are dropped. Any text is readable. */
export const parseTsc = (root: string, stdout: string): Parsed => ({
  findings: stdout.split("\n").flatMap((line) => tscLine(root, line.replace(/\r$/, ""))),
  readable: true,
});

const EslintMessage = Schema.Struct({
  ruleId: Schema.optionalKey(Schema.NullOr(Schema.String)),
  message: Schema.String,
  line: Schema.optionalKey(Schema.Number),
});

const EslintOutput = Schema.Array(
  Schema.Struct({ filePath: Schema.String, messages: Schema.Array(EslintMessage) }),
);

const decodeEslint = Schema.decodeUnknownOption(Schema.fromJsonString(EslintOutput));

/** Parses `eslint -f json`. Unreadable output is `readable: false`. Warnings count as findings. */
export const parseEslint = (root: string, stdout: string): Parsed =>
  Option.match(decodeEslint(stdout), {
    onNone: () => ({ findings: [], readable: false }),
    onSome: (files) => ({
      readable: true,
      findings: files.flatMap((entry) =>
        entry.messages.map((message): Finding => {
          const rule = message.ruleId ?? undefined;

          const base = {
            message: cleanMessage(root, message.message),
            file: relativeTo(root, entry.filePath),
            line: Math.max(1, Math.trunc(message.line ?? 1)),
          };

          return rule === undefined ? base : { ...base, rule };
        }),
      ),
    }),
  });

const Violation = Schema.Struct({
  from: Schema.String,
  to: Schema.String,
  rule: Schema.Struct({ name: Schema.String, severity: Schema.String }),
});

const DepcruiseOutput = Schema.Struct({
  summary: Schema.Struct({ violations: Schema.Array(Violation) }),
});

const decodeDepcruise = Schema.decodeUnknownOption(Schema.fromJsonString(DepcruiseOutput));

/** Parses `depcruise --output-type json`: violations of severity error or warn; `info` and `ignore` are dropped. */
export const parseDepcruise = (root: string, stdout: string): Parsed =>
  Option.match(decodeDepcruise(stdout), {
    onNone: () => ({ findings: [], readable: false }),
    onSome: (output) => ({
      readable: true,
      findings: output.summary.violations
        .filter((v) => v.rule.severity === "error" || v.rule.severity === "warn")
        .map(
          (v): Finding => ({
            message: cleanMessage(root, `${v.from} imports ${v.to}`),
            file: relativeTo(root, v.from),
            rule: v.rule.name,
          }),
        ),
    }),
  });

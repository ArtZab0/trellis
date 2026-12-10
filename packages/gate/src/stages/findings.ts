import { Effect, FileSystem } from "effect";
import type { Finding } from "@trellis/schema";
import type { StageFail, StageResult, StageSummary } from "../stage.js";
import type { ToolResult } from "../tool-runner.js";

/** Code-unit order: the same on every machine and locale. */
export const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Sorts by file, line, rule, message (a missing file, line or rule sorts first). */
export const sortFindings = (findings: ReadonlyArray<Finding>): ReadonlyArray<Finding> =>
  [...findings].sort(
    (a, b) =>
      cmp(a.file ?? "", b.file ?? "") ||
      (a.line ?? 0) - (b.line ?? 0) ||
      cmp(a.rule ?? "", b.rule ?? "") ||
      cmp(a.message, b.message),
  );

const ansi = new RegExp(`${String.fromCharCode(27)}\\[[0-9;?]*[ -/]*[@-~]`, "g");

/** Removes ANSI escape sequences. */
export const stripAnsi = (text: string): string => text.replace(ansi, "");

const isControl = (char: string): boolean => {
  const code = char.codePointAt(0) ?? 0;

  return code < 32 || code === 127 || (code >= 128 && code <= 159);
};

/** Removes ANSI sequences and control characters (newlines and tabs become spaces first). */
export const printable = (text: string): string =>
  Array.from(stripAnsi(text).replace(/[\n\r\t]/g, " "))
    .filter((char) => !isControl(char))
    .join("");

const tempPath = /(?:[^\s'"()<>]*\/)?trellis-gate-[A-Za-z0-9_-]+\/?/g;

const withSlash = (root: string): string => (root.endsWith("/") ? root : `${root}/`);

/** Removes the absolute `root` and any `trellis-gate-*` temp path from `text`. */
export const relativize = (root: string, text: string): string => {
  const noTemp = text.replace(tempPath, "");

  return root.startsWith("/") ? noTemp.split(withSlash(root)).join("") : noTemp;
};

/** Turns an absolute path under `root` into a repo-relative posix path; other paths pass through. */
export const relativeTo = (root: string, path: string): string => {
  const posix = path.replace(/\\/g, "/").replace(tempPath, "");
  const base = withSlash(root);

  return posix.startsWith(base) ? posix.slice(base.length) : posix.replace(/^(?:\.\/)+/, "");
};

/** Text with no ANSI, no control characters, no absolute `root` path and no temp-dir path; may be empty. */
export const cleanText = (root: string, text: string): string =>
  printable(relativize(root, stripAnsi(text))).trim();

/** The first non-empty line of a text, cleaned. */
export const firstLine = (root: string, text: string): string =>
  cleanText(root, text.split("\n").find((line) => line.trim() !== "") ?? "");

/** Like `cleanText`, but never empty: schema text must be non-empty. */
export const cleanMessage = (root: string, text: string): string => {
  const cleaned = cleanText(root, text);

  return cleaned === "" ? "(no message)" : cleaned;
};

/** One tool's parsed findings. `readable` is false when the output was not in the expected format. */
export interface Parsed {
  readonly findings: ReadonlyArray<Finding>;
  readonly readable: boolean;
}

const tailLines = 20;

/** The last 20 non-blank lines of `stderr` (or `stdout` when stderr is blank), cleaned, as one message. */
export const tailMessage = (root: string, result: ToolResult): string => {
  const text = result.stderr.trim() === "" ? result.stdout : result.stderr;

  const lines = text
    .split("\n")
    .map((line) => cleanText(root, line))
    .filter((line) => line !== "");

  return lines.slice(-tailLines).join(" | ");
};

/**
 * What one tool run contributes (the only rule ids are `tool-exit` and `tool-output`). Any parsed
 * finding counts, whatever the exit code. A non-zero exit with none becomes one finding with the
 * output tail. A zero exit with unreadable output is a failure too.
 */
export const judge = (
  root: string,
  tool: string,
  result: ToolResult,
  parsed: Parsed,
): ReadonlyArray<Finding> => {
  if (parsed.findings.length > 0) return sortFindings(parsed.findings);

  if (result.exitCode !== 0) {
    const tail = tailMessage(root, result);

    return [
      {
        message: `${tool} exited ${String(result.exitCode)} with no findings${tail === "" ? "" : `: ${tail}`}`,
        rule: "tool-exit",
      },
    ];
  }

  return parsed.readable
    ? []
    : [{ message: `${tool} printed output that could not be read`, rule: "tool-output" }];
};

/** A pass, or a failure holding the sorted findings. */
export const verdictOf = (
  stage: string,
  findings: ReadonlyArray<Finding>,
  summary: StageSummary,
): StageResult => {
  if (findings.length === 0) return { verdict: "pass", summary };

  const failed: StageFail = {
    verdict: "fail",
    summary,
    what: `${stage}: ${String(findings.length)} finding(s)`,
    findings: sortFindings(findings),
    repro: { inputs: {} },
  };

  return failed;
};

const scrub = (real: string, finding: Finding): Finding => {
  const message = relativize(real, finding.message);

  return finding.file === undefined
    ? { ...finding, message }
    : { ...finding, message, file: relativeTo(real, finding.file) };
};

/**
 * `verdictOf` after also stripping the real path of `root` (a symlinked checkout prints the
 * resolved path in tool output) from every message and file.
 */
export const finish = (
  root: string,
  stage: string,
  findings: ReadonlyArray<Finding>,
  summary: StageSummary,
): Effect.Effect<StageResult, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const real = yield* fs.realPath(root).pipe(Effect.orElseSucceed(() => root));

    return verdictOf(
      stage,
      real === root ? findings : findings.map((finding) => scrub(real, finding)),
      summary,
    );
  });

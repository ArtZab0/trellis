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

const withSlash = (root: string): string => (root.endsWith("/") ? root : `${root}/`);

/** Turns an absolute path under `root` into a repo-relative posix path; other paths pass through. */
export const relativeTo = (root: string, path: string): string => {
  const base = withSlash(root);
  const posix = path.replace(/\\/g, "/");

  return posix.startsWith(base) ? posix.slice(base.length) : posix.replace(/^(?:\.\/)+/, "");
};

/** Cleans a tool message: no ANSI or control characters, no absolute `root` paths. */
export const cleanMessage = (root: string, text: string): string => {
  const cleaned = printable(text).split(withSlash(root)).join("").trim();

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
    .map((line) => cleanMessage(root, line))
    .filter((line) => line !== "(no message)");

  return lines.slice(-tailLines).join(" | ");
};

/**
 * What one tool run contributes. Any parsed finding counts, whatever the exit code. A non-zero exit
 * with none becomes one finding with the output tail. A zero exit with unreadable output is a failure too.
 */
export const judge = (
  root: string,
  tool: string,
  result: ToolResult,
  parsed: Parsed,
): ReadonlyArray<Finding> => {
  if (parsed.findings.length > 0) return parsed.findings;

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

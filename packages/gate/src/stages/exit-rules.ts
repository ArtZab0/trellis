import type { Finding } from "@trellis/schema";
import { stripControl } from "../shape.js";
import type { PinnedTool, ToolResult } from "../tool-runner.js";

/** How many trailing stderr lines a tool that failed without findings contributes. */
export const stderrTailLines = 20;

const ansi = new RegExp(`${String.fromCharCode(27)}\\[[0-9;?]*[ -/]*[@-~]`, "g");

/** Removes ANSI colour and cursor sequences. */
export const stripAnsi = (text: string): string => text.replace(ansi, "");

/** Removes the absolute project root, so the same commit prints the same text on every machine. */
export const relativize = (root: string, text: string): string =>
  root.startsWith("/") ? text.split(`${root.replace(/\/+$/, "")}/`).join("") : text;

/** Message text with no ANSI, no absolute project path and no control characters. */
export const cleanText = (root: string, text: string): string =>
  stripControl(relativize(root, stripAnsi(text)));

/** The first non-empty line of a text, cleaned. */
export const firstLine = (root: string, text: string): string =>
  cleanText(root, text.split("\n").find((line) => line.trim() !== "") ?? "");

const compare = (a: string | number | undefined, b: string | number | undefined): number =>
  a === b ? 0 : (a ?? "") < (b ?? "") ? -1 : 1;

/** Findings in a stable order: file, line, rule, message. */
export const sortFindings = (findings: ReadonlyArray<Finding>): ReadonlyArray<Finding> =>
  findings.toSorted(
    (a, b) =>
      compare(a.file, b.file) ||
      compare(a.line ?? 0, b.line ?? 0) ||
      compare(a.rule, b.rule) ||
      compare(a.message, b.message),
  );

/** What a tool's output parser found: `parsed` is false when the output was not the expected report. */
export interface Parsed {
  readonly parsed: boolean;
  readonly findings: ReadonlyArray<Finding>;
}

const stderrTail = (root: string, tool: PinnedTool, result: ToolResult): Finding => {
  const lines = stripAnsi(result.stderr)
    .split("\n")
    .filter((line) => line.trim() !== "")
    .slice(-stderrTailLines);

  return {
    message:
      lines.length === 0
        ? `${tool} exited with code ${String(result.exitCode)}`
        : cleanText(root, lines.join("\n")),
    rule: `${tool}-exit`,
  };
};

/**
 * Exit code and findings must agree. Findings fail the stage whatever the exit code. A non-zero
 * exit with no finding fails with one finding holding the last stderr lines. A zero exit whose
 * output could not be read fails too. An empty list means the tool passed.
 */
export const judge = (
  tool: PinnedTool,
  root: string,
  result: ToolResult,
  parsed: Parsed,
): ReadonlyArray<Finding> => {
  if (parsed.findings.length > 0) return sortFindings(parsed.findings);

  if (result.exitCode !== 0) return [stderrTail(root, tool, result)];

  return parsed.parsed
    ? []
    : [{ message: `${tool} exited 0 but printed no readable report`, rule: "unreadable-output" }];
};

import type { CheckOrigin as CheckOriginSchema, Finding } from "@trellis/schema";
import { cleanText, firstLine, type Parsed, relativeTo, stripAnsi } from "./findings.js";

type CheckOrigin = typeof CheckOriginSchema.Type;

/** Tests seen and passed per origin; only origins with at least one test appear. */
export type OriginCounts = Readonly<
  Partial<Record<CheckOrigin, { count: number; passed: number }>>
>;

/** Computed origin of a test file (repo-relative to the package dir); unknown files are implementer. */
export type OriginOf = (file: string) => CheckOrigin;

/** What a vitest TAP report held. */
export interface TapReport extends Parsed {
  readonly tests: number;
  readonly files: number;
  readonly origins: OriginCounts;
}

const countOrigins = (found: ReadonlyArray<TapTest>, originOf: OriginOf): OriginCounts => {
  const counts: Partial<Record<CheckOrigin, { count: number; passed: number }>> = {};

  for (const test of found) {
    const origin = originOf(splitName(test.name).file);
    const seen = counts[origin] ?? { count: 0, passed: 0 };

    counts[origin] = { count: seen.count + 1, passed: seen.passed + (test.ok ? 1 : 0) };
  }

  return counts;
};

interface TapTest {
  readonly ok: boolean;
  readonly name: string;
  readonly block: string;
}

const testLine = /^(ok|not ok) \d+ - (.*?)(?: # (?:time=[\d.]+ms|SKIP|TODO).*)?$/;

const splitName = (name: string): { file: string; title: string } => {
  const at = name.indexOf(" > ");

  return at === -1
    ? { file: name, title: "" }
    : { file: name.slice(0, at), title: name.slice(at + 3) };
};

const field = (block: string, pattern: RegExp): string | undefined => pattern.exec(block)?.[1];

const locationOf = (block: string): { path: string; line: number } | undefined => {
  const where = /\n {4}at: "(.*?):(\d+):\d+"/.exec(block);
  const line = Number(where?.[2]);

  return where?.[1] === undefined || !Number.isInteger(line) || line < 1
    ? undefined
    : { path: where[1], line };
};

const detailOf = (root: string, block: string): string => {
  const errorName = field(block, /\n {8}name: "(.*)"/) ?? "Error";

  const message =
    field(block, /\n {8}message: "([\s\S]*?)"\n {4}(?:at|actual|expected|\.\.\.)/) ?? "";

  const first = firstLine(root, message);

  return first === "" ? errorName : `${errorName}: ${first}`;
};

const failureFinding = (root: string, dir: string, test: TapTest): Finding => {
  const { file, title } = splitName(test.name);
  const detail = detailOf(root, test.block);

  const where = locationOf(test.block);

  const own = `${dir === "." ? "" : `${dir}/`}${file}`;

  const finding: Finding = {
    message: cleanText(root, title === "" ? detail : `${title}: ${detail}`),
    file: where === undefined ? own : relativeTo(root, where.path),
    rule: title === "" ? "suite-failed" : "test-failed",
  };

  return where === undefined ? finding : { ...finding, line: where.line };
};

const tests = (lines: ReadonlyArray<string>): ReadonlyArray<TapTest> => {
  const found: Array<{ line: string; rest: string[] }> = [];

  for (const line of lines) {
    if (testLine.test(line)) found.push({ line, rest: [] });
    else found.at(-1)?.rest.push(line);
  }

  return found.flatMap(({ line, rest }) => {
    const match = testLine.exec(line);
    const block = rest.map((text) => `\n${text}`).join("");

    return match?.[2] === undefined ? [] : [{ ok: match[1] === "ok", name: match[2], block }];
  });
};

/**
 * Findings from `vitest run --reporter=tap-flat` (printed to stdout): one per `not ok`. `root` is
 * the repo root (absolute paths are made relative to it) and `dir` the package directory the run
 * used as cwd. Durations (`# time=`) and stack text are dropped.
 */
export const parseTap = (
  root: string,
  dir: string,
  stdout: string,
  originOf: OriginOf = () => "implementer",
): TapReport => {
  const text = stripAnsi(stdout);
  const start = text.indexOf("TAP version");

  if (start === -1) return { readable: false, findings: [], tests: 0, files: 0, origins: {} };

  const found = tests(text.slice(start).split("\n"));

  return {
    readable: true,
    findings: found.filter((test) => !test.ok).map((test) => failureFinding(root, dir, test)),
    tests: found.length,
    files: new Set(found.map((test) => splitName(test.name).file)).size,
    origins: countOrigins(found, originOf),
  };
};

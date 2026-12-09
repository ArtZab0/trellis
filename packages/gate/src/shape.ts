import type { Finding, StageFailure } from "@trellis/schema";
import type { StageFail, StageId } from "./stage.js";

/** ADR-0017 caps. */
export const maxFindings = 50;
export const maxWhat = 200;

const isPrintable = (char: string): boolean => {
  const code = char.codePointAt(0) ?? 0;

  return code >= 32 && code !== 127 && !(code >= 128 && code <= 159);
};

/** Removes control characters; an empty result becomes a placeholder because schema text is non-empty. */
export const stripControl = (text: string): string => {
  const stripped = Array.from(text).filter(isPrintable).join("");

  return stripped === "" ? "(no printable text)" : stripped;
};

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

const cleanFinding = (finding: Finding): Finding => {
  const cleaned: Mutable<Finding> = { message: stripControl(finding.message) };

  if (finding.file !== undefined) cleaned.file = stripControl(finding.file);

  if (finding.line !== undefined) cleaned.line = finding.line;

  if (finding.rule !== undefined) cleaned.rule = stripControl(finding.rule);

  if (finding.fix !== undefined) cleaned.fix = stripControl(finding.fix);

  return cleaned;
};

/** The exact command that reruns one stage with the same seed. */
export const rerunCommand = (stage: StageId, seed: number): string =>
  `trellis gate --stage ${stage} --seed ${String(seed)}`;

/** Turns a failed stage result into an ADR-0017 failure: capped, sanitized, with `rerun`. */
export const shapeFailure = (
  stage: StageId,
  seed: number,
  failed: StageFail,
  inputs: Readonly<Record<string, string>>,
): StageFailure => ({
  stage,
  what: Array.from(stripControl(failed.what)).slice(0, maxWhat).join(""),
  findings: failed.findings.slice(0, maxFindings).map(cleanFinding),
  truncated: Math.max(0, failed.findings.length - maxFindings),
  repro: { seed, inputs: { ...inputs, ...failed.repro.inputs } },
  rerun: rerunCommand(stage, seed),
});

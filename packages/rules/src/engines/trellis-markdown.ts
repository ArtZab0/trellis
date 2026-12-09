import { minimatch } from "minimatch";
import type { Violation } from "../types.js";
import type { Check } from "./trellis-config.js";

const relativeTo = (root: string, file: string): string => {
  const base = root.endsWith("/") ? root : `${root}/`;
  return file.startsWith(base) ? file.slice(base.length) : file;
};

const hit = (globs: ReadonlyArray<string>, rel: string): boolean =>
  globs.some((g) => minimatch(rel, g.replace(/^(?:\.\/)+/, ""), { dot: true }));

/** Findings of a `markdown` check for one `.md` file of `bytes` UTF-8 bytes, at 1:1. */
export const markdownFindings = (
  id: string,
  c: Check,
  root: string,
  file: string,
  bytes: number,
): ReadonlyArray<Violation> => {
  if (c.check !== "markdown") return [];
  const rel = relativeTo(root, file);
  const at = (detail: string): Violation => ({
    rule: id,
    file,
    line: 1,
    col: 1,
    message: `see message.md of rule ${id}: ${detail}`,
  });
  if (!hit(c.allow, rel)) return [at(`${rel} is not in a path where markdown is allowed`)];
  if (hit(c.capped, rel) && bytes > c.max) {
    return [at(`${rel} is ${String(bytes)} bytes, over the cap of ${String(c.max)}`)];
  }
  return [];
};

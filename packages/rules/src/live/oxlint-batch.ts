import { resolve } from "node:path";
import {
  type Finding,
  type OxlintPlugin,
  type OxlintRules,
  pluginScopes,
  scopeOf,
} from "../engines/oxlint-config.js";
import type { Violation } from "../types.js";

export interface Configured {
  readonly id: string;
  readonly rules: OxlintRules;
}

export const batches = (
  configured: ReadonlyArray<Configured>,
): ReadonlyArray<ReadonlyArray<Configured>> => {
  const out: Configured[][] = [];

  for (const c of configured) {
    const fits = out.find((b) =>
      b.every((o) => Object.keys(c.rules).every((k) => !(k in o.rules))),
    );

    if (fits === undefined) out.push([c]);
    else fits.push(c);
  }

  return out;
};

export const configText = (
  batch: ReadonlyArray<Configured>,
  plugins: ReadonlyArray<OxlintPlugin>,
): string => {
  const rules = batch.reduce<Record<string, ReadonlyArray<unknown>>>(
    (all, c) => ({ ...all, ...c.rules }),
    {},
  );

  const used = new Set(Object.keys(rules).map(scopeOf));
  const jsPlugins = plugins.flatMap((p) => (used.has(p.name) ? [p.entry] : []));
  const scopes = pluginScopes(Object.keys(rules));

  const base = { categories: { correctness: "off" }, jsPlugins, rules };

  return JSON.stringify(scopes.length === 0 ? base : { ...base, plugins: scopes });
};

const LINE_BREAK = /\r\n|[\n\r\u2028\u2029]/;

// WHY: oxlint counts columns in UTF-8 bytes; ESLint and editors count UTF-16 units, so we convert (ADR-0019).
const utf16Col = (text: string, line: number, byteCol: number): number => {
  const lineText = text.split(LINE_BREAK)[line - 1] ?? "";

  return (
    Buffer.from(lineText, "utf8")
      .subarray(0, byteCol - 1)
      .toString("utf8").length + 1
  );
};

export interface Sources {
  readonly inputs: ReadonlyMap<string, string>;
  readonly texts: ReadonlyMap<string, string>;
  readonly root: string;
}

export const toViolations = (
  findings: ReadonlyArray<Finding>,
  owner: ReadonlyMap<string, string>,
  { inputs, texts, root }: Sources,
): ReadonlyArray<Violation> =>
  findings.flatMap((f) => {
    const rule = owner.get(f.ruleKey);
    const abs = resolve(root, f.filename);
    const file = inputs.get(abs);

    return rule === undefined || file === undefined
      ? []
      : [
          {
            rule,
            file,
            line: f.line,
            col: utf16Col(texts.get(abs) ?? "", f.line, f.col),
            message: "",
          },
        ];
  });

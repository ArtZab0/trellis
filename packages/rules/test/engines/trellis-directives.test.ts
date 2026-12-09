import { Effect, FileSystem, Option } from "effect";
import { describe, expect, it } from "vitest";
import { trellisEngine } from "../../src/engines/trellis.js";
import type { LoadedRule } from "../../src/index.js";
import { diskFs } from "./disk-fs.js";

const rule = (config: object): LoadedRule => ({
  dir: "/virtual",
  pkg: {
    version: 1,
    id: "r",
    kind: "structure",
    engine: "trellis",
    scope: { include: ["**/*.ts"] },
    tier: 1,
    message: "message.md",
    fixtures: { bad: "fixtures/bad", good: "fixtures/good" },
    config: "config",
  },
  message: { headline: "Headline.", fix: "do the fix.", body: "" },
  configText: Option.some(JSON.stringify(config)),
  baseline: Option.none(),
  fixtures: { bad: [], good: [] },
});

const spots = async (check: "comments" | "suppressions", text: string, allow?: string[]) => {
  const fs = { ...diskFs, readFileString: () => Effect.succeed(text) };

  const eng = await Effect.runPromise(
    trellisEngine.pipe(Effect.provideService(FileSystem.FileSystem, fs)),
  );

  const out = await Effect.runPromise(
    eng.run([rule(allow === undefined ? { check } : { check, allow })], ["/a.ts"], { root: "/" }),
  );

  return out.map((v) => [v.line, v.col]);
};

describe("markers are directives, not words", () => {
  it.each([
    "// hack, see eslint-disable stuff",
    "// we avoid @ts-ignore here",
    "/* the trellis-ignore marker */",
    "// eslint-disabled is not a directive",
  ])("%s is prose: not a suppression, but a plain comment", async (c) => {
    const text = `${c}\nexport {};\n`;
    expect(await spots("suppressions", text)).toEqual([]);
    expect(await spots("comments", text)).toEqual([[1, 1]]);
  });

  it.each([
    "/* eslint no-console: off */",
    '/* eslint eqeqeq: ["error", "always"] */',
    "// istanbul ignore next",
    "/* c8 ignore start */",
    "/* v8 ignore next */",
    "// Stryker disable next-line all",
    "// jscpd:ignore-start",
    "// jscpd:ignore-end",
    "// tslint:disable-next-line",
    "// deno-lint-ignore no-explicit-any",
    "/**\n * @ts-ignore\n */",
    "//   eslint-disable-line",
    "/* eslint-disable */",
  ])("%j is a directive: suppressed and exempt from comments", async (c) => {
    const text = `${c}\nexport {};\n`;
    expect(await spots("suppressions", text)).toEqual([[1, 1]]);
    expect(await spots("comments", text)).toEqual([]);
  });

  it("does not treat eslint-enable, eslint-env, prettier-ignore or a line eslint comment as suppressions", async () => {
    const text = [
      "/* eslint-enable */",
      "/* eslint-env node */",
      "// prettier-ignore",
      "// eslint no-console: off",
      "export {};",
      "",
    ].join("\n");

    expect(await spots("suppressions", text)).toEqual([]);
  });

  it("allow accepts the new marker names", async () => {
    const text = "// istanbul ignore next\nexport {};\n";
    expect(await spots("suppressions", text, ["istanbul-ignore"])).toEqual([]);
  });
});

describe("license header", () => {
  it.each([
    "// Copyright 2026 X",
    "/* (c) 2026 X */",
    "/* SPDX-License-Identifier: MIT */",
    "/*\n * Copyright 2026\n */",
  ])("allows %j before code", async (c) => {
    expect(await spots("comments", `${c}\nexport {};\n`)).toEqual([]);
  });

  it.each([
    "// see the Copyright file",
    "// SPDX-License-Identifier mentioned",
    "// TODO Copyright",
  ])("flags %j: it does not start like a license", async (c) => {
    expect(await spots("comments", `${c}\nexport {};\n`)).toEqual([[1, 1]]);
  });

  it("flags a license-looking comment after code", async () => {
    expect(await spots("comments", "export {};\n// Copyright 2026\n")).toEqual([[2, 1]]);
  });
});

describe("exported scope", () => {
  it.each([
    ['declare module "x" {\n  /** f. */\n  export function f(): void;\n}\n'],
    ['/** M. */\ndeclare module "x" {\n  function f(): void;\n}\n'],
    [
      "declare namespace N {\n  /** v. */\n  const v: number;\n  /** I. */\n  interface I {\n    /** a. */\n    a: number;\n  }\n}\n",
    ],
    ["/** N. */\ndeclare namespace N {}\n"],
    ["declare global {\n  /** W. */\n  interface W {}\n}\n"],
  ])("treats ambient module members as public API: %j", async (text) => {
    expect(await spots("comments", text)).toEqual([]);
  });

  it("inside export namespace only exported statements are public", async () => {
    const text = [
      "export namespace N {",
      "  /** public. */",
      "  export const p = 1;",
      "  /** private. */",
      "  const q = 2;",
      "}",
      "",
    ].join("\n");

    expect(await spots("comments", text)).toEqual([[4, 3]]);
  });

  it("still flags plain comments inside ambient modules", async () => {
    expect(await spots("comments", 'declare module "x" {\n  // note\n}\n')).toEqual([[2, 3]]);
  });
});

describe("review round 2", () => {
  it.each([
    "/* explanation\n * @ts-expect-error */",
    "/**\n * why\n * @ts-ignore\n */",
    "/* a\n   @ts-ignore */",
  ])("%j: a TS marker on the last line of a block comment is a directive", async (c) => {
    const text = `${c}\nexport {};\n`;
    expect(await spots("suppressions", text)).toEqual([[1, 1]]);
    expect(await spots("comments", text)).toEqual([]);
  });

  it("a TS marker on a middle line, or another marker on the last line, is prose", async () => {
    for (const c of ["/* a\n @ts-ignore\n b */", "/* a\n eslint-disable */"]) {
      expect(await spots("suppressions", `${c}\nexport {};\n`)).toEqual([]);
    }
  });

  it("/**/ is not a JSDoc", async () => {
    expect(await spots("comments", "/**/\nexport const a = 1;\n")).toEqual([[1, 1]]);
  });

  it("accepts a /*! Copyright banner as a license header", async () => {
    expect(await spots("comments", "/*! Copyright 2026 X */\nexport {};\n")).toEqual([]);
    expect(await spots("comments", "/*!\n * (c) 2026 X\n */\nexport {};\n")).toEqual([]);
  });

  it("strips * only from block comments, so an allow prefix with * matches a line comment", async () => {
    const text = "// * item\n/* * other */\nexport {};\n";
    expect(await spots("comments", text, ["* item"])).toEqual([[2, 1]]);
    expect(await spots("comments", "// item\nexport {};\n", ["* item"])).toEqual([[1, 1]]);
  });

  it.each([
    '/* eslint no-console: "off", quotes: [2, "double"] */',
    "/*eslint semi:0*/",
    "/* eslint eqeqeq: error */",
    "/* eslint foo: [1] */",
  ])("%s is an eslint inline config", async (c) => {
    expect(await spots("suppressions", `${c}\nexport {};\n`)).toEqual([[1, 1]]);
  });

  it("prose starting with eslint is not an inline config", async () => {
    const text = "/* eslint rules: how we configure it */\nexport {};\n";
    expect(await spots("suppressions", text)).toEqual([]);
    expect(await spots("comments", text)).toEqual([[1, 1]]);
  });

  it.each([
    "/* node:coverage ignore next */",
    "// node:coverage disable",
    "// node:coverage enable",
  ])("%s is a directive", async (c) => {
    expect(await spots("suppressions", `${c}\nexport {};\n`)).toEqual([[1, 1]]);
    expect(await spots("suppressions", `${c}\nexport {};\n`, ["node:coverage"])).toEqual([]);
  });
});

describe("empty JSDoc", () => {
  it.each(["/** */", "/***/", "/**\n *\n */", "/**\n * \n * \n */"])(
    "does not count %j as documentation",
    async (c) => {
      expect(await spots("comments", `${c}\nexport const a = 1;\n`)).toEqual([[1, 1]]);
    },
  );

  it("accepts a JSDoc with content", async () => {
    expect(await spots("comments", "/**\n * Adds.\n */\nexport const a = 1;\n")).toEqual([]);
  });
});

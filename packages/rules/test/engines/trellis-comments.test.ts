import { Effect, FileSystem, Option } from "effect";
import { describe, expect, it } from "vitest";
import { trellisEngine } from "../../src/engines/trellis.js";
import type { Engine, LoadedRule } from "../../src/index.js";
import { diskFs } from "./disk-fs.js";

const rule = (id: string, config: string): LoadedRule => ({
  dir: "/virtual",
  pkg: {
    version: 1,
    id,
    kind: "structure",
    engine: "trellis",
    scope: { include: ["**/*.ts"] },
    tier: 1,
    message: "message.md",
    fixtures: { bad: "fixtures/bad", good: "fixtures/good" },
    config: "config",
  },
  message: { headline: "Headline.", fix: "do the fix.", body: "" },
  configText: Option.some(config),
  baseline: Option.none(),
  fixtures: { bad: [], good: [] },
});

const engine: Engine = await Effect.runPromise(
  trellisEngine.pipe(Effect.provideService(FileSystem.FileSystem, diskFs)),
);

const check = (name: "comments" | "suppressions", allow?: ReadonlyArray<string>) =>
  rule("r", JSON.stringify(allow === undefined ? { check: name } : { check: name, allow }));

/** Findings of `r` in one in-memory file, as [line, col] pairs. */
const spots = async (r: LoadedRule, text: string, file = "/a.ts") => {
  const fs = { ...diskFs, readFileString: () => Effect.succeed(text) };

  const eng = await Effect.runPromise(
    trellisEngine.pipe(Effect.provideService(FileSystem.FileSystem, fs)),
  );

  const out = await Effect.runPromise(eng.run([r], [file], { root: "/" }));

  return out.map((v) => [v.line, v.col]);
};

const flagged = (text: string, allow?: ReadonlyArray<string>) =>
  spots(check("suppressions", allow), text);

const comments = (text: string, allow?: ReadonlyArray<string>) =>
  spots(check("comments", allow), text);

describe("suppressions check", () => {
  it.each([
    "// eslint-disable-next-line no-console",
    "// eslint-disable-line no-console",
    "/* eslint-disable no-console */",
    "// @ts-ignore",
    "// @ts-expect-error: because",
    "// @ts-nocheck",
    "// biome-ignore lint/suspicious/noExplicitAny: x",
    "// oxlint-disable-next-line no-debugger",
    "// trellis-ignore",
    "/** @ts-ignore */",
  ])("flags %s at the comment start", async (c) => {
    expect(await flagged(`const a = 1; ${c}\nconst b = 2;\n`)).toEqual([[1, 14]]);
  });

  it("does not flag eslint-enable, ordinary comments or words that merely start alike", async () => {
    const text = [
      "/* eslint-enable no-console */",
      "// eslint-disables are bad",
      "// see trellis-ignored",
      "const s = '// @ts-ignore';",
      "const t = `// eslint-disable`;",
      "",
    ].join("\n");

    expect(await flagged(text)).toEqual([]);
  });

  it("reports one finding per comment and finds block comments on later lines", async () => {
    const text = "\n\n  /* eslint-disable\n     @ts-ignore */\nexport {};\n";
    expect(await flagged(text)).toEqual([[3, 3]]);
  });

  it("counts a comment once, wherever it sits", async () => {
    const text = [
      "function f(/* @ts-ignore */ a: number) { // @ts-ignore",
      "  return a; /* @ts-nocheck */ // trellis-ignore",
      "  // @ts-ignore",
      "}",
      "",
    ].join("\n");

    expect(await flagged(text)).toEqual([
      [1, 12],
      [1, 42],
      [2, 13],
      [2, 31],
      [3, 3],
    ]);
  });

  it("allow exempts the listed markers only", async () => {
    const text = "// @ts-expect-error\n// @ts-ignore\n// eslint-disable-line\n";
    expect(await flagged(text, ["@ts-expect-error"])).toEqual([
      [2, 1],
      [3, 1],
    ]);
    expect(await flagged(text, ["@ts-expect-error", "@ts-ignore", "eslint-disable"])).toEqual([]);
  });

  it("ignores JSX text that looks like a comment and finds JSX comments", async () => {
    const text = "export const v = <p>// @ts-ignore{/* @ts-ignore */}</p>;\n";
    const out = await spots(check("suppressions"), text, "/a.tsx");
    expect(out).toEqual([[1, 35]]);
  });

  it("reports 1-based UTF-16 columns", async () => {
    expect(await flagged('const s = "\u{1F600}"; // @ts-ignore\n')).toEqual([[1, 17]]);
  });

  it("uses the rule id and an empty detail", async () => {
    const fs = { ...diskFs, readFileString: () => Effect.succeed("// @ts-ignore\n") };

    const eng = await Effect.runPromise(
      trellisEngine.pipe(Effect.provideService(FileSystem.FileSystem, fs)),
    );

    const out = await Effect.runPromise(
      eng.run([rule("no-sup", '{"check":"suppressions"}')], ["/a.ts"], { root: "/" }),
    );

    expect(out.map((v) => [v.rule, v.message])).toEqual([["no-sup", ""]]);
  });
});

describe("comments check: allowed forms", () => {
  it.each([
    ["a WHY line with an ADR id", "// WHY: sorted for determinism (ADR-0018)\nconst a = 1;\n"],
    ["a WHY block with an ADR path", "/* WHY: see docs/adr/0018-x.md */\nconst a = 1;\n"],
    ["JSDoc on an exported function", "/** Adds. */\nexport function f() {}\n"],
    ["JSDoc on an exported const", "/** Adds. */\nexport const f = 1;\n"],
    ["JSDoc on an export default", "/** Adds. */\nexport default function f() {}\n"],
    [
      "JSDoc on an exported class and members",
      "/** C. */\nexport class C {\n  /** x. */\n  x = 1;\n  /** m. */\n  m() {}\n}\n",
    ],
    [
      "JSDoc on interface members",
      "/** I. */\nexport interface I {\n  /** a. */\n  a: number;\n  /** m. */\n  m(): void;\n}\n",
    ],
    [
      "JSDoc on exported object type properties",
      "/** T. */\nexport type T = {\n  /** a. */\n  a: number;\n  b: {\n    /** c. */\n    c: string;\n  };\n};\n",
    ],
    ["JSDoc on enum members", "/** E. */\nexport enum E {\n  /** A. */\n  A,\n}\n"],
    ["a license header", "/* SPDX-License-Identifier: Apache-2.0 */\nexport {};\n"],
    [
      "a copyright line",
      "// Copyright 2026 Someone\n\n// SPDX-License-Identifier: MIT\nexport {};\n",
    ],
    ["a triple-slash directive", '/// <reference types="node" />\nexport {};\n'],
    ["a shebang", "#!/usr/bin/env node\nexport {};\n"],
    ["a suppression comment (owned by the other check)", "// @ts-ignore\nconst a: number = 'x';\n"],
    ["no comments at all", "export const a = 1;\n"],
  ])("allows %s", async (_n, text) => {
    expect(await comments(text)).toEqual([]);
  });

  it("allows a comment starting with an allowed prefix, after // or /* and whitespace", async () => {
    const text = "// TODO(M2-08): later\n/*   TODO(M2-08): again */\nexport {};\n";
    expect(await comments(text, ["TODO(M2-08):"])).toEqual([]);
    expect(await comments(text)).toEqual([
      [1, 1],
      [2, 1],
    ]);
    expect(await comments("// see TODO(M2-08): x\nexport {};\n", ["TODO(M2-08):"])).toEqual([
      [1, 1],
    ]);
  });
});

describe("comments check: violations", () => {
  it.each([
    ["a plain line comment", "// hello\nexport {};\n"],
    ["a plain block comment", "/* hello */\nexport {};\n"],
    ["a WHY comment without an ADR", "// WHY: because\nexport {};\n"],
    ["a trailing comment", "export const a = 1; // one\n"],
    ["JSDoc on a non-exported declaration", "/** Adds. */\nfunction f() {}\n"],
    [
      "JSDoc inside a function body",
      "export function f() {\n  /** x. */\n  const a = 1;\n  return a;\n}\n",
    ],
    ["a first JSDoc followed by another", "/** one. */\n/** two. */\nexport const a = 1;\n"],
    [
      "JSDoc on a property of a non-exported type",
      "type T = {\n  /** a. */\n  a: number;\n};\nexport type U = T;\n",
    ],
    ["a copyright line after code", "export {};\n// Copyright 2026\n"],
    ["a doc comment on an export list", "/** x. */\nexport { a };\nconst a = 1;\n"],
    ["a comment before a closing brace", "export function f() {\n  return 1;\n  // done\n}\n"],
  ])("flags %s", async (_n, text) => {
    expect((await comments(text)).length).toBeGreaterThan(0);
  });

  it("reports at the comment start with 1-based lines and columns", async () => {
    expect(await comments("export {};\n\n  // note\n")).toEqual([[3, 3]]);
  });

  it("does not count a comment twice", async () => {
    const text = "const a = 1; /* x */ /* y */\n// z\nexport {};\n";
    expect(await comments(text)).toEqual([
      [1, 14],
      [1, 22],
      [2, 1],
    ]);
  });

  it("says which form is allowed for a WHY comment without an ADR", async () => {
    const fs = { ...diskFs, readFileString: () => Effect.succeed("// WHY: x\n// other\n") };

    const eng = await Effect.runPromise(
      trellisEngine.pipe(Effect.provideService(FileSystem.FileSystem, fs)),
    );

    const out = await Effect.runPromise(eng.run([check("comments")], ["/a.ts"], { root: "/" }));
    expect(out[0]?.message).toContain("must reference an ADR");
    expect(out[1]?.message).toBe("");
  });
});

describe("trellis comments and suppressions decodeConfig", () => {
  const decode = (text: string) => Effect.runPromise(Effect.result(engine.decodeConfig(text)));

  it.each([
    '{"check":"comments"}',
    '{"check":"comments","allow":["TODO(M2-08):"]}',
    '{"check":"suppressions"}',
    '{"check":"suppressions","allow":["@ts-expect-error","eslint-disable"]}',
  ])("accepts %s", async (text) => {
    expect((await decode(text))._tag).toBe("Success");
  });

  it.each([
    ["suppressions with max", '{"check":"suppressions","max":1}'],
    ["comments with max", '{"check":"comments","max":1}'],
    ["an unknown marker in allow", '{"check":"suppressions","allow":["@ts-nope"]}'],
    ["eslint-enable in allow", '{"check":"suppressions","allow":["eslint-enable"]}'],
    ["an empty allow entry", '{"check":"comments","allow":[""]}'],
    ["a non-array allow", '{"check":"comments","allow":"x"}'],
    ["an unknown key", '{"check":"comments","deny":[]}'],
  ])("rejects %s", async (_n, text) => {
    expect((await decode(text))._tag).toBe("Failure");
  });
});

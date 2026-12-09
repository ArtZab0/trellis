import { Effect, FileSystem, Option } from "effect";
import { describe, expect, it } from "vitest";
import { trellisEngine } from "../../src/engines/trellis.js";
import { parseConfig } from "../../src/engines/trellis-config.js";
import type { LoadedRule } from "../../src/index.js";
import { diskFs } from "./disk-fs.js";

const config = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    check: "markdown",
    max: 100,
    allow: ["docs/**", "README.md"],
    capped: ["docs/plans/**"],
    ...over,
  });

const rule = (text: string): LoadedRule => ({
  dir: "/virtual",
  pkg: {
    version: 1,
    id: "markdown-cap",
    kind: "structure",
    engine: "trellis",
    scope: { include: ["**/*.md"] },
    tier: 1,
    message: "message.md",
    fixtures: { bad: "fixtures/bad", good: "fixtures/good" },
    config: "config.json",
  },
  message: { headline: "Headline.", fix: "do the fix.", body: "" },
  configText: Option.some(text),
  baseline: Option.none(),
  fixtures: { bad: [], good: [] },
});

const runOn = async (files: Readonly<Record<string, string>>, text = config(), root = "/proj") => {
  const fs = { ...diskFs, readFileString: (p: string) => Effect.succeed(files[p] ?? "") };

  const engine = await Effect.runPromise(
    trellisEngine.pipe(Effect.provideService(FileSystem.FileSystem, fs)),
  );

  const r = await Effect.runPromise(
    Effect.result(engine.run([rule(text)], Object.keys(files), { root })),
  );

  if (r._tag === "Failure") throw new Error(String(r.failure));

  return r.success;
};

describe("markdown config", () => {
  const decode = (text: string) => Effect.runPromise(Effect.result(parseConfig(text)));

  it("accepts max, allow and capped", async () => {
    expect((await decode(config()))._tag).toBe("Success");
  });

  it.each([
    ["no max", { max: undefined }],
    ["no allow", { allow: undefined }],
    ["no capped", { capped: undefined }],
    ["zero max", { max: 0 }],
    ["an unknown key", { extra: 1 }],
  ])("rejects %s", async (_n, over) => {
    expect((await decode(config(over)))._tag).toBe("Failure");
  });

  it("rejects an empty allow", async () => {
    expect((await decode(config({ allow: [] })))._tag).toBe("Failure");
  });

  it("rejects capped on another check", async () => {
    const r = await decode(JSON.stringify({ check: "file-lines", max: 5, capped: ["x"] }));
    expect(r._tag).toBe("Failure");
  });
});

describe("markdown check", () => {
  it("flags a stray .md at 1:1 with the file as given", async () => {
    const vs = await runOn({ "/proj/src/notes.md": "hi" });
    expect(vs).toHaveLength(1);
    expect(vs[0]).toMatchObject({
      rule: "markdown-cap",
      file: "/proj/src/notes.md",
      line: 1,
      col: 1,
    });
    expect(vs[0]?.message).toContain("src/notes.md");
  });

  it("flags a capped file over the cap, with size and cap in the detail", async () => {
    const vs = await runOn({ "/proj/docs/plans/p.md": "x".repeat(101) });
    expect(vs).toHaveLength(1);
    expect(vs[0]?.message).toContain("101 bytes");
    expect(vs[0]?.message).toContain("cap of 100");
  });

  it("passes a capped file at or under the cap", async () => {
    expect(await runOn({ "/proj/docs/plans/p.md": "x".repeat(100) })).toEqual([]);
  });

  it("does not cap an allowed human doc, however large", async () => {
    expect(
      await runOn({
        "/proj/docs/ARCH.md": "x".repeat(50_000),
        "/proj/README.md": "y".repeat(5_000),
      }),
    ).toEqual([]);
  });

  it("counts UTF-8 bytes, not characters", async () => {
    const text = "é".repeat(60);
    expect(text.length).toBe(60);
    const vs = await runOn({ "/proj/docs/plans/p.md": text });
    expect(vs[0]?.message).toContain("120 bytes");
  });

  it("ignores files that are not .md", async () => {
    expect(await runOn({ "/proj/src/a.ts": "x", "/proj/notes.txt": "x".repeat(500) })).toEqual([]);
  });

  it("matches .MD and .markdown too", async () => {
    const vs = await runOn({
      "/proj/src/A.MD": "x",
      "/proj/src/b.markdown": "x",
      "/proj/docs/plans/c.markdown": "x".repeat(101),
    });

    expect(vs.map((v) => v.file).sort()).toEqual([
      "/proj/docs/plans/c.markdown",
      "/proj/src/A.MD",
      "/proj/src/b.markdown",
    ]);
  });

  it("normalises backslashes in paths and root", async () => {
    const vs = await runOn({ "C:\\proj\\src\\a.md": "x" }, config(), "C:\\proj");
    expect(vs).toHaveLength(1);
    expect(vs[0]?.message).toContain("src/a.md");
  });

  it("fails with an EngineError for a file outside the root, not a stray", async () => {
    const fs = { ...diskFs, readFileString: () => Effect.succeed("x") };

    const engine = await Effect.runPromise(
      trellisEngine.pipe(Effect.provideService(FileSystem.FileSystem, fs)),
    );

    const r = await Effect.runPromise(
      Effect.result(engine.run([rule(config())], ["/elsewhere/a.md"], { root: "/proj" })),
    );

    expect(r._tag).toBe("Failure");

    if (r._tag === "Failure") expect(r.failure).toMatchObject({ _tag: "EngineError" });
  });
});

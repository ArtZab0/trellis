import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Effect, FileSystem, Option } from "effect";
import { describe, expect, it } from "vitest";
import { Engines, loadRulePackage } from "../src/index.js";
import { diskFs } from "./engines/disk-fs.js";

const fixtures = join(fileURLToPath(new URL(".", import.meta.url)), "fixtures");

const run = (dir: string) =>
  Effect.runPromise(
    loadRulePackage(dir).pipe(
      Effect.provideService(FileSystem.FileSystem, diskFs),
      Effect.provideService(Engines, new Map()),
      Effect.result,
    ),
  );

const hash = (n: number) => `sha256:${String(n).repeat(64).slice(0, 64)}`;
const loc = (n: number) => ({ file: "src/a.ts", hash: hash(n) });

/** Copy of `no-throw` whose manifest names `baseline.json` holding `text` (if given). */
const withBaseline = (text: string | undefined): string => {
  const dir = join(mkdtempSync(join(tmpdir(), "trellis-baseline-")), "no-throw");
  cpSync(join(fixtures, "valid/no-throw"), dir, { recursive: true });
  const yaml = readFileSync(join(dir, "rule.yaml"), "utf8");
  writeFileSync(join(dir, "rule.yaml"), `${yaml}baseline: baseline.json\n`);

  if (text !== undefined) writeFileSync(join(dir, "baseline.json"), text);

  return dir;
};

const baselineJson = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    version: 1,
    rule: "no-throw",
    count: 2,
    locations: [loc(1), loc(2)],
    ...over,
  });

const failure = async (dir: string) => {
  const r = await run(dir);

  if (r._tag !== "Failure") throw new Error("expected a load failure");

  return r.failure;
};

describe("loadRulePackage baseline", () => {
  it("a rule without a baseline loads with none", async () => {
    const r = await run(join(fixtures, "valid/no-throw"));
    expect(r._tag === "Success" && r.success.baseline).toEqual(Option.none());
  });

  it("exposes a valid baseline on the loaded rule", async () => {
    const r = await run(withBaseline(baselineJson()));
    expect(r._tag).toBe("Success");

    if (r._tag === "Success") {
      expect(Option.isSome(r.success.baseline) && r.success.baseline.value.count).toBe(2);
    }
  });

  it("accepts an empty baseline", async () => {
    const r = await run(withBaseline(baselineJson({ count: 0, locations: [] })));
    expect(r._tag).toBe("Success");
  });

  it("a count different from the number of locations is invalid-baseline", async () => {
    const e = await failure(withBaseline(baselineJson({ count: 3 })));
    expect(e).toMatchObject({ reason: "invalid-baseline", rule: "no-throw" });
    expect(e.message).toContain("count 3");
    expect(e.path).toMatch(/baseline\.json$/);
  });

  it("a baseline of another rule is invalid-baseline", async () => {
    const e = await failure(withBaseline(baselineJson({ rule: "other" })));
    expect(e).toMatchObject({ reason: "invalid-baseline", rule: "no-throw" });
    expect(e.message).toContain("other");
  });

  it("duplicate hashes are invalid-baseline", async () => {
    const e = await failure(withBaseline(baselineJson({ locations: [loc(1), loc(1)] })));
    expect(e).toMatchObject({ reason: "invalid-baseline", rule: "no-throw" });
    expect(e.message).toContain("more than once");
  });

  it("a missing baseline file is invalid-baseline", async () => {
    const e = await failure(withBaseline(undefined));
    expect(e).toMatchObject({ reason: "invalid-baseline", rule: "no-throw" });
    expect(e.fix).not.toBe("");
  });

  it("a baseline that breaks the contract is a core load error", async () => {
    const e = await failure(withBaseline('{"version":1,"rule":"no-throw"}'));
    expect(e).toMatchObject({ _tag: "InvalidContract" });
  });
});

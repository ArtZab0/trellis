import { Effect, Option } from "effect";
import { describe, expect, it } from "vitest";
import { parseBase } from "../src/live/base-flag.js";

const run = (argv: ReadonlyArray<string>) => Effect.runPromise(Effect.result(parseBase(argv)));

describe("parseBase", () => {
  it("is none when --base is absent", async () => {
    expect(await run(["gate"])).toMatchObject({ _tag: "Success", success: Option.none() });
  });

  it("reads --base=ref and --base ref", async () => {
    expect(await run(["gate", "--base=main"])).toMatchObject({ success: Option.some("main") });
    expect(await run(["gate", "--base", "main"])).toMatchObject({ success: Option.some("main") });
  });

  it("fails on a bare or empty --base", async () => {
    expect((await run(["gate", "--base"]))._tag).toBe("Failure");
    expect((await run(["gate", "--base="]))._tag).toBe("Failure");
  });
});

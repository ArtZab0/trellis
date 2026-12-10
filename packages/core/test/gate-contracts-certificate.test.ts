import { Result } from "effect";
import { describe, expect, it } from "vitest";
import { certificateContract, parseContract, printContract } from "../src/index.js";
import { check } from "./support.js";

// One contract per file so vitest runs the 1000-run properties in parallel workers.
describe("CORE-01 M1-04 Certificate round-trips: parse(print(x)) equals x", () => {
  it("CORE-01 Certificate, 1000 runs, fixed seed", async () => {
    const contract = certificateContract;
    const property = (value: unknown): void => {
      const parsed = parseContract(contract, "generated.json", printContract(contract, value));
      expect(Result.isSuccess(parsed) ? parsed.success : parsed.failure).toEqual(value);
    };

    expect(await check(contract, property)).toBe("Passed");
  }, 60_000);
});

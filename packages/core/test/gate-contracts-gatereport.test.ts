import { Result } from "effect";
import { describe, expect, it } from "vitest";
import { gateReportContract, parseContract, printContract } from "../src/index.js";
import { checkGateReport } from "./support.js";

// One contract per file so vitest runs the 1000-run properties in parallel workers.
describe("CORE-01 M1-04 GateReport round-trips: parse(print(x)) equals x", () => {
  it("CORE-01 GateReport, 1000 runs, fixed seed", async () => {
    const contract = gateReportContract;
    const property = (value: unknown): void => {
      const parsed = parseContract(contract, "generated.json", printContract(contract, value));
      expect(Result.isSuccess(parsed) ? parsed.success : parsed.failure).toEqual(value);
    };

    expect(await checkGateReport(property)).toBe("Passed");
  }, 60_000);
});

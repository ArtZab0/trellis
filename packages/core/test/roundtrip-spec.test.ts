import { describe, expect, it } from "vitest";
import { specContract } from "../src/index.js";

import { roundTrips } from "./support.js";

// Split from roundtrip.test.ts: Spec is the slowest contract, so it gets its own worker.
describe("CORE-01 M1-02 Spec contract round-trips: parse(print(x)) equals x", () => {
  it("CORE-01 Spec, 1000 runs, fixed seed", async () => {
    expect(await roundTrips(specContract)).toBe("Passed");
  }, 180_000);
});

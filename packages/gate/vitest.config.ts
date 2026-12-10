import { defineConfig } from "vitest/config";

/** Only top-level `test/*.test.ts`: fixture projects hold `*.test.ts` files that must not be run. */
export default defineConfig({
  test: { include: ["test/*.test.ts"], exclude: ["**/node_modules/**", "**/fixtures/**"] },
});

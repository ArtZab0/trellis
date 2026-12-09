import { defineConfig } from "vitest/config";

/** Only `test/`: rule fixtures under `rules/` include `*.test.ts` files that must not be run. */
export default defineConfig({
  test: { include: ["test/**/*.test.ts"], testTimeout: 60_000 },
});

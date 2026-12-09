import { defineConfig } from "vitest/config";

/** The live doctor/sync exit test: runs only via `pnpm test:live`, never in `pnpm verify`. */
export default defineConfig({
  test: { include: ["test/live/**/*.live.ts"], testTimeout: 120_000, fileParallelism: false },
});

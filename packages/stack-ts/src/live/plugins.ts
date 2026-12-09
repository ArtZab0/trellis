import { fileURLToPath } from "node:url";
import type { OxlintPlugin } from "@trellis/rules";

const entry = (relative: string): string => fileURLToPath(new URL(relative, import.meta.url));

/**
 * The vendored oxlint JS plugins (ADR-0019) as absolute paths, resolved from this package so the
 * list is the same under `src/` (tests) and `dist/` (CLI). Pass it to `makeEngines`.
 *
 * The plugins load as TypeScript through Node type stripping, which Node refuses under
 * `node_modules`. So this works only from a workspace or source checkout, until the package ships
 * compiled plugins.
 */
export const stackTsOxlintPlugins: ReadonlyArray<OxlintPlugin> = [
  { name: "anti-slop", entry: entry("../../vendor/anti-slop/src/index.ts") },
  { name: "anti-slop-effect", entry: entry("../../vendor/anti-slop/src/effect/index.ts") },
];

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const read = (path: string): string => readFileSync(join(root, path), "utf8");

describe("M3-04 gate image", () => {
  it("Dockerfile PNPM_VERSION matches package.json packageManager", () => {
    const pkg = read("package.json").match(/"packageManager":\s*"pnpm@([^"]+)"/)?.[1];
    const image = read("tooling/gate-image/Dockerfile").match(/^ARG PNPM_VERSION=(\S+)/m)?.[1];
    expect(pkg).toBeDefined();
    expect(image).toBe(pkg);
  });
});

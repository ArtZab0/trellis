import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Result } from "effect";
import { describe, expect, it } from "vitest";
import {
  type Contract,
  configContract,
  constitutionContract,
  parseContract,
} from "../src/index.js";

const here = fileURLToPath(new URL(".", import.meta.url));
const fixtures = join(here, "fixtures");
const read = (path: string): string => readFileSync(path, "utf8");

import { roundTrips } from "./support.js";

const contractFor = (name: string): Contract<unknown> =>
  name.startsWith("config") ? configContract : constitutionContract;

describe("CORE-01 every contract round-trips: parse(print(x)) equals x", () => {
  it("CORE-01 TrellisConfig, 1000 runs, fixed seed", async () => {
    expect(await roundTrips(configContract)).toBe("Passed");
  }, 60_000);

  it("CORE-01 Constitution, 1000 runs, fixed seed", async () => {
    expect(await roundTrips(constitutionContract)).toBe("Passed");
  }, 60_000);
});

describe("valid files load", () => {
  it("the example trellis.yaml loads", () => {
    const parsed = parseContract(
      configContract,
      "trellis.yaml",
      read(join(fixtures, "valid/trellis.yaml")),
    );

    expect(Result.isSuccess(parsed)).toBe(true);
    expect(Result.isSuccess(parsed) && parsed.success.mode).toBe("maintenance");
  });

  it("this repo's .trellis/constitution.yaml loads", () => {
    const file = join(here, "../../../.trellis/constitution.yaml");
    expect(Result.isSuccess(parseContract(constitutionContract, file, read(file)))).toBe(true);
  });
});

const invalid = readdirSync(join(fixtures, "invalid"))
  .filter((name) => /^(config|constitution)-\d\d-/.test(name))
  .sort();

describe("CORE-02 invalid files produce a LoadError with file, line and a one-line fix", () => {
  it("CORE-02 has 20 invalid fixtures", () => {
    expect(invalid).toHaveLength(20);
  });

  it.each(invalid)("CORE-02 %s", (name) => {
    const parsed = parseContract(contractFor(name), name, read(join(fixtures, "invalid", name)));
    expect(Result.isFailure(parsed)).toBe(true);

    if (Result.isFailure(parsed)) {
      const { _tag, file, line, column, path, message, fix } = parsed.failure;
      expect(file).toBe(name);
      expect(line).toBeGreaterThan(0);
      expect(fix).not.toBe("");
      expect(fix).not.toContain("\n");
      expect({ _tag, line, column, path, message, fix }).toMatchSnapshot();
    }
  });
});

describe("CORE-03 unknown version is rejected with an upgrade hint", () => {
  it("CORE-03 version 2", () => {
    const name = "config-version-2.yaml";
    const parsed = parseContract(configContract, name, read(join(fixtures, "invalid", name)));
    expect(Result.isFailure(parsed) && parsed.failure._tag).toBe("UnsupportedVersion");
    expect(Result.isFailure(parsed) && parsed.failure.fix).toMatch(
      /^Upgrade Trellis to a release that reads version 2/,
    );
    expect(Result.isFailure(parsed) && parsed.failure.line).toBe(1);
  });
});

describe("M2-08 the optional rules block of trellis.yaml", () => {
  const base = read(join(fixtures, "valid/trellis.yaml"));

  const withRules = (block: string) =>
    parseContract(configContract, "trellis.yaml", `${base}rules:\n${block}\n`);

  it("accepts dirs and exclude, each optional, and keeps them", () => {
    const parsed = withRules(
      '  dirs: [packages/stack-ts/rules, rules]\n  exclude: ["**/fixtures/**", "vendor/**"]',
    );

    expect(Result.isSuccess(parsed) && parsed.success.rules).toEqual({
      dirs: ["packages/stack-ts/rules", "rules"],
      exclude: ["**/fixtures/**", "vendor/**"],
    });
    expect(Result.isSuccess(withRules("  {}"))).toBe(true);
    expect(Result.isSuccess(parseContract(configContract, "trellis.yaml", base))).toBe(true);
  });

  it.each([
    ["an empty dir", '  dirs: [""]'],
    ["an empty exclude glob", '  exclude: [""]'],
    ["an absolute dir", "  dirs: [/etc/rules]"],
    ["a drive-letter dir", '  dirs: ["C:/rules"]'],
    ["a dir with a .. segment", "  dirs: [a/../../b]"],
    ["a leading .. dir", "  dirs: [../rules]"],
    ["an empty dirs list", "  dirs: []"],
    ["an empty exclude list", "  exclude: []"],
    ["a backslash in an exclude glob", "  exclude: ['a\\\\b/**']"],
    ["an unknown key", "  extra: 1"],
  ])("rejects %s", (_name, block) => {
    expect(Result.isFailure(withRules(block))).toBe(true);
  });

  it("allows names that merely contain dots", () => {
    expect(Result.isSuccess(withRules("  dirs: [..rules, a/b..c, ./rules]"))).toBe(true);
  });
});

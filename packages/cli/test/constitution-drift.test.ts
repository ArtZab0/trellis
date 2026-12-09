import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { constitutionContract, parseContract } from "@trellis/core";
import { describe, expect, it } from "vitest";
import { constitutionYaml } from "../src/commands/templates.js";

const parsed = (file: string, text: string) => {
  const r = parseContract(constitutionContract, file, text);

  if (r._tag === "Failure") throw new Error(`${file} does not parse: ${String(r.failure)}`);

  return r.success;
};

describe("constitution template", () => {
  it("has the same markdown block as this repo's .trellis/constitution.yaml", () => {
    const repoFile = fileURLToPath(new URL("../../../.trellis/constitution.yaml", import.meta.url));
    const repo = parsed(repoFile, readFileSync(repoFile, "utf8"));

    const template = parsed(
      "template",
      constitutionYaml({ name: "acme", repo: "acme/acme", owner: "@acme/core", stack: "ts" }),
    );

    expect(template.markdown).toEqual(repo.markdown);
  });
});

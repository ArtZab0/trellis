import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type Derived, deriveFiles } from "../files.ts";

const root = join(fileURLToPath(new URL(".", import.meta.url)), "../../../..");

/** The repo's `schemas/` directory. */
export const schemasDir = join(root, "schemas");

/** Every derived file of this repo, read from its constitution on disk. */
export const derivedFiles = (): ReadonlyArray<Derived> => {
  const file = join(root, ".trellis/constitution.yaml");

  return deriveFiles(root, { file, text: readFileSync(file, "utf8") });
};

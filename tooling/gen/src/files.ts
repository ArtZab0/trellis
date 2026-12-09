import { constitutionContract, parseContract } from "@trellis/core";
import { codeownersFor } from "@trellis/github";
import { jsonSchemaFiles } from "@trellis/schema";
import { Result } from "effect";

/** A file `pnpm gen` owns: absolute path and exact text, or why it could not be derived. */
export type Derived = Result.Result<{ readonly path: string; readonly text: string }, string>;

/** The constitution file as read from disk: its path and its text. */
export interface ConstitutionSource {
  readonly file: string;
  readonly text: string;
}

const codeowners = (root: string, source: ConstitutionSource): Derived => {
  const parsed = parseContract(constitutionContract, source.file, source.text);

  if (Result.isFailure(parsed)) {
    const { line, message, fix } = parsed.failure;

    return Result.fail(`${source.file}:${String(line)}: ${message}. ${fix}`);
  }

  return Result.succeed({ path: `${root}/CODEOWNERS`, text: codeownersFor(parsed.success) });
};

/** Every derived file: one JSON Schema per contract, and CODEOWNERS from the constitution. */
export const deriveFiles = (
  root: string,
  constitution: ConstitutionSource,
): ReadonlyArray<Derived> => [
  ...jsonSchemaFiles().map(({ file, text }) =>
    Result.succeed({ path: `${root}/schemas/${file}`, text }),
  ),
  codeowners(root, constitution),
];

import { TrellisCheckConfig } from "@trellis/schema";
import { Effect, Result, Schema } from "effect";
import { parseJsonText } from "../json-text.js";
import { EngineConfigError } from "../types.js";

/** The suppression markers the `suppressions` check knows, and the names `allow` may list. */
export const MARKERS = [
  "eslint-disable",
  "eslint-config",
  "@ts-ignore",
  "@ts-expect-error",
  "@ts-nocheck",
  "biome-ignore",
  "oxlint-disable",
  "trellis-ignore",
  "istanbul-ignore",
  "c8-ignore",
  "v8-ignore",
  "stryker-disable",
  "jscpd:ignore-start",
  "jscpd:ignore-end",
  "node:coverage",
  "tslint:disable",
  "deno-lint-ignore",
] as const;

export type Marker = (typeof MARKERS)[number];

type SizeCheckName = "file-lines" | "function-lines" | "complexity" | "params";

/** A validated rule config. */
export type Check =
  | { readonly check: SizeCheckName; readonly max: number }
  | { readonly check: "suppressions"; readonly allow: ReadonlyArray<Marker> }
  | { readonly check: "comments"; readonly allow: ReadonlyArray<string> }
  | {
      readonly check: "markdown";
      readonly max: number;
      readonly allow: ReadonlyArray<string>;
      readonly capped: ReadonlyArray<string>;
    };

const configError = (message: string) => new EngineConfigError({ message });

const isSizeCheck = (c: TrellisCheckConfig["check"]): c is SizeCheckName =>
  c === "file-lines" || c === "function-lines" || c === "complexity" || c === "params";

const isMarker = (name: string): name is Marker => MARKERS.some((m) => m === name);

const decodeJson = (text: string) =>
  Effect.gen(function* () {
    const json = yield* parseJsonText(text);

    const decoded = Schema.decodeUnknownResult(TrellisCheckConfig, { onExcessProperty: "error" })(
      json,
    );

    if (Result.isFailure(decoded)) {
      return yield* configError(
        `must be { "check": ..., "max": <n>, "allow": [...], "capped": [...] } with no other keys: ${String(decoded.failure)}`,
      );
    }

    return decoded.success;
  });

type Decoded = TrellisCheckConfig;

const markdownCheck = (c: Decoded): Effect.Effect<Check, EngineConfigError> => {
  const { max, allow, capped } = c;

  if (max === undefined || allow === undefined || capped === undefined) {
    return configError(`check "markdown" requires "max", "allow" and "capped"`);
  }

  if (allow.length === 0) return configError(`check "markdown" requires a non-empty "allow"`);

  return Effect.succeed({ check: "markdown", max, allow, capped });
};

const sizeCheck = (check: SizeCheckName, c: Decoded): Effect.Effect<Check, EngineConfigError> => {
  if (c.allow !== undefined) return configError(`check "${check}" does not take "allow"`);

  if (c.max === undefined) return configError(`check "${check}" requires "max"`);

  return Effect.succeed({ check, max: c.max });
};

const markerList = (
  allow: ReadonlyArray<string>,
): Effect.Effect<ReadonlyArray<Marker>, EngineConfigError> =>
  Effect.forEach(allow, (name) =>
    isMarker(name)
      ? Effect.succeed(name)
      : configError(`"allow" names unknown marker "${name}"; known markers: ${MARKERS.join(", ")}`),
  );

const textCheck = (c: Decoded): Effect.Effect<Check, EngineConfigError> => {
  if (c.max !== undefined) return configError(`check "${c.check}" does not take "max"`);

  if (c.check === "comments") return Effect.succeed({ check: "comments", allow: c.allow ?? [] });

  return markerList(c.allow ?? []).pipe(
    Effect.map((allow): Check => ({ check: "suppressions", allow })),
  );
};

/**
 * `{ "check": ..., "max"?: <n>, "allow"?: [...], "capped"?: [...] }` (ADR-0018).
 * - `file-lines`, `function-lines`, `complexity`, `params`: `max` is required, `allow` and `capped` are rejected.
 * - `suppressions`: optional `allow` of marker names (see `MARKERS`); `max` and `capped` are rejected.
 * - `comments`: optional `allow` of extra allowed comment prefixes; `max` and `capped` are rejected.
 * - `markdown`: `max` (bytes), a non-empty `allow` (globs) and `capped` (globs) are all required.
 */
export const parseConfig = (text: string): Effect.Effect<Check, EngineConfigError> =>
  Effect.gen(function* () {
    const c = yield* decodeJson(text);

    if (c.check === "markdown") return yield* markdownCheck(c);

    if (c.capped !== undefined)
      return yield* configError(`check "${c.check}" does not take "capped"`);

    return isSizeCheck(c.check) ? yield* sizeCheck(c.check, c) : yield* textCheck(c);
  });

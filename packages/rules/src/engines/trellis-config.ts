import { TrellisCheckConfig } from "@trellis/schema";
import { Effect, Schema } from "effect";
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
    const json = yield* Effect.try({
      try: (): unknown => JSON.parse(text),
      catch: (e) => configError(`is not valid JSON: ${e instanceof Error ? e.message : "?"}`),
    });
    const decoded = Schema.decodeUnknownResult(TrellisCheckConfig, { onExcessProperty: "error" })(
      json,
    );
    if (decoded._tag === "Failure") {
      return yield* configError(
        `must be { "check": ..., "max": <n>, "allow": [...], "capped": [...] } with no other keys: ${String(decoded.failure)}`,
      );
    }
    return decoded.success;
  });

/**
 * `{ "check": ..., "max"?: <n>, "allow"?: [...], "capped"?: [...] }` (ADR-0018).
 * - `file-lines`, `function-lines`, `complexity`, `params`: `max` is required, `allow` and `capped` are rejected.
 * - `suppressions`: optional `allow` of marker names (see `MARKERS`); `max` and `capped` are rejected.
 * - `comments`: optional `allow` of extra allowed comment prefixes; `max` and `capped` are rejected.
 * - `markdown`: `max` (bytes), a non-empty `allow` (globs) and `capped` (globs) are all required.
 */
export const parseConfig = (text: string): Effect.Effect<Check, EngineConfigError> =>
  Effect.gen(function* () {
    const { check, max, allow, capped } = yield* decodeJson(text);
    if (check === "markdown") {
      if (max === undefined || allow === undefined || capped === undefined) {
        return yield* configError(`check "markdown" requires "max", "allow" and "capped"`);
      }
      if (allow.length === 0) {
        return yield* configError(`check "markdown" requires a non-empty "allow"`);
      }
      return { check, max, allow, capped };
    }
    if (capped !== undefined) return yield* configError(`check "${check}" does not take "capped"`);
    if (isSizeCheck(check)) {
      if (allow !== undefined) return yield* configError(`check "${check}" does not take "allow"`);
      if (max === undefined) return yield* configError(`check "${check}" requires "max"`);
      return { check, max };
    }
    if (max !== undefined) return yield* configError(`check "${check}" does not take "max"`);
    if (check === "comments") return { check, allow: allow ?? [] };
    const markers: Marker[] = [];
    for (const name of allow ?? []) {
      if (!isMarker(name)) {
        return yield* configError(
          `"allow" names unknown marker "${name}"; known markers: ${MARKERS.join(", ")}`,
        );
      }
      markers.push(name);
    }
    return { check, allow: markers };
  });

import { Effect, Schema } from "effect";
import { EngineConfigError } from "./types.js";

const parseJson = Schema.decodeUnknownResult(Schema.fromJsonString(Schema.Unknown));

/** Parses JSON text to an `unknown` value; text that is not JSON is an `EngineConfigError`. */
export const parseJsonText = (text: string): Effect.Effect<unknown, EngineConfigError> =>
  Effect.fromResult(parseJson(text)).pipe(
    Effect.mapError((e) => new EngineConfigError({ message: `is not valid JSON: ${e.message}` })),
  );

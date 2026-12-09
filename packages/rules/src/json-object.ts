import { Predicate, type Schema } from "effect";

/** True for a JSON object (not an array, not `null`, not a primitive). */
export const isJsonObject = (value: Schema.Json): value is Schema.JsonObject =>
  Predicate.isObject(value);

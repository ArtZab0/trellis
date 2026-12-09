import { sha256 } from "@trellis/schema";
import { Option, Result, Schema } from "effect";
import { isJsonObject } from "./json-object.js";

const parse = Schema.decodeUnknownResult(Schema.fromJsonString(Schema.Json));

const stable = (v: Schema.Json): string => {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;

  if (isJsonObject(v)) {
    const entries = Object.entries(v)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, item]) => `${JSON.stringify(k)}:${stable(item)}`);

    return `{${entries.join(",")}}`;
  }

  return JSON.stringify(v);
};

/** The canonical form of a JSON config text, or none when it is not JSON. */
export const canonicalConfig = (text: string): Option.Option<string> => {
  const r = parse(text);

  return Result.isSuccess(r) ? Option.some(stable(r.success)) : Option.none();
};

/** `sha256:<hex>` of the canonical config; `none` when the text is not JSON. */
export const configHash = (text: string): Option.Option<string> =>
  Option.map(canonicalConfig(text), sha256);

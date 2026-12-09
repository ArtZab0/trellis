import { sha256 } from "@trellis/schema";
import { Option, Result, Schema } from "effect";

const parse = Schema.decodeUnknownResult(Schema.fromJsonString(Schema.Unknown));

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** JSON with object keys sorted recursively and no whitespace. */
const stable = (v: unknown): string => {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (isRecord(v)) {
    const keys = Object.keys(v).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(",")}}`;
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

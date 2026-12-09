import { Option } from "effect";

export const find = (xs: ReadonlyArray<string>, k: string): Option.Option<string> =>
  Option.fromNullable(xs.find((x) => x === k));

export const isMissing = (x: string | undefined): boolean => x === undefined;

export const withDefault = (x: string | undefined = undefined): string => x ?? "null";

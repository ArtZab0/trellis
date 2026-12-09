export type UndefinedStatus = "a" | "b" | "c" | undefined;

export type NullableStatus = "a" | "b" | "c" | null;

export type LeadingNullStatus = null | "a" | "b" | "c";

export type MixedNullStatus = "a" | null | "b" | "c" | undefined;

export type MiddleNullStatus = "a" | "b" | null | "c";

export interface Holder {
  readonly status: "a" | "b" | "c" | null;
}

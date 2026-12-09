export type FrozenStatus = Readonly<"a" | "b" | "c">;

export interface Holder {
  readonly state: Readonly<"a" | "b" | "c">;
  readonly phase: NonNullable<"a" | "b" | "c" | null>;
}

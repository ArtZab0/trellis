export type estate = "a" | "b" | "c";

export type Interstate = "a" | "b" | "c";

export type misstep = "a" | "b" | "c";

export type backstage = "a" | "b" | "c";

export type RealEstate = "a" | "b" | "c";

export type Nullable = "a" | "b" | null;

export type Foo = "x" | "y";

export type MixedStatus = Foo | "a" | "b" | "c";

export type FrozenStatus = Readonly<"a" | "b">;

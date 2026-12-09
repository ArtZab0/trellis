export const a = ["x", "y"] as const;
export const b = { k: 1 } as const;
export const c = <const>["z"];
export const d = { k: 1 } satisfies { k: number };
export const t = (x: string) => `t${x}` as const;
export const f = (x: unknown): string => (typeof x === "string" ? x : "");

export const a = ["x", "y"] as const;
export const b = { k: 1 } as const;
export const c = <const>["z"];
export const f = (x: unknown): string => (typeof x === "string" ? x : "");

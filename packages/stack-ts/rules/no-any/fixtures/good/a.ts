export const f = (x: unknown): number => (typeof x === "string" ? x.length : 0);

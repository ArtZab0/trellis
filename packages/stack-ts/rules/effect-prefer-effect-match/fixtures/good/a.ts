export const a = (x: string): number => (x === "a" ? 1 : 2);
export const b = (x: string, y: string): number => (x === "a" ? 1 : y === "b" ? 2 : 3);
export const c = (x: string, y: string): number => (x === y ? 1 : x === "b" ? 2 : 3);

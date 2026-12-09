export const a = (x: string | number): string => (typeof x === "string" ? x : String(x));
export const b = (x: unknown): boolean => {
  if (typeof x === "number") return true;
  return false;
};
export const c = (x: unknown) => typeof x;

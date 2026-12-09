export const isString = (x: unknown): x is string => typeof x === "string";
export function isNumber(x: unknown): x is number {
  return typeof x === "number";
}
export const hasWindow = typeof window === "undefined";

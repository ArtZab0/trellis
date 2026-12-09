export const isString = (x: unknown): x is string => {
  const inner = (y: unknown): boolean => typeof y === "string";
  return inner(x);
};

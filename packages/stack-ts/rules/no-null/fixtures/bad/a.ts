export type MaybeName = string | null;

export const find = (xs: ReadonlyArray<string>, k: string) => {
  const i = xs.indexOf(k);
  if (i < 0) return null;
  return xs[i];
};

export const isMissing = (x: unknown): boolean => x === null;

export const withDefault = (x = null): string => x ?? "";

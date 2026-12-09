export const sum = (xs: ReadonlyArray<number>) => {
  const out: number[] = [];
  for (let i = 0; i < xs.length; i++) out.push(xs[i] ?? 0);
  return out;
};

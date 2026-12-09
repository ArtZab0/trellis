export const sum = (xs: ReadonlyArray<number>) => xs.reduce((a, b) => a + b, 0);

export const double = (xs: ReadonlyArray<number>) => {
  const out: number[] = [];
  for (const x of xs) out.push(x * 2);
  return out;
};

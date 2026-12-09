export const first = (xs: ReadonlyArray<string>) => {
  for (let x of xs) return x;
  return "";
};

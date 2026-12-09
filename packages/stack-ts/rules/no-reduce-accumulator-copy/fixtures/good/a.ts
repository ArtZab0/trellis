const xs = [1, 2, 3];
export const a = xs.reduce<number[]>((acc, x) => {
  acc.push(x);
  return acc;
}, []);
export const b = xs.reduce((sum, x) => sum + x, 0);
export const c = xs.reduce((acc, x) => {
  acc.set(x, x);
  return acc;
}, new Map<number, number>());

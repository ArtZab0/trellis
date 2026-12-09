const xs = [1, 2, 3];
export const evens = xs.filter((x) => x % 2 === 0).map((x) => x * 2);
export const doubled = xs.map((x) => x * 2).filter((x) => x > 2);

export const typed = (list: ReadonlyArray<number>): ReadonlyArray<number> =>
  list.filter((x) => x > 0).map((x) => x + 1);

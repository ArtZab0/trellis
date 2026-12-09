const xs = [1, 2, 3];
export const lazy = xs
  .values()
  .filter((x) => x % 2 === 0)
  .map((x) => x * 2)
  .toArray();
export const one = xs.map((x) => x * 2);
export const flat = xs.flatMap((x) => (x % 2 === 0 ? [x * 2] : []));
export const unknownReceiver = (source: { filter: (f: () => boolean) => { map: (f: () => number) => number } }) =>
  source.filter(() => true).map(() => 1);

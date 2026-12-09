const options = { skip: 1, only: 2 };
export const a = options.skip + options.only;
export const b = [1, 2, 3].slice(options.skip);
export const c = (list: { skip: (n: number) => number }) => list.skip(2);

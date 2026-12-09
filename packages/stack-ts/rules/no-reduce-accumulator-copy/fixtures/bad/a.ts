const xs = [1, 2, 3];
export const a = xs.reduce((acc, x) => Object.assign({}, acc, { [x]: x }), {});
export const b = xs.reduce((acc, x) => Array.from(acc).concat([x]), [] as number[]);
export const c = xs.reduce((acc, x) => acc.concat([x]), [] as number[]);
export const d = xs.reduce((acc, x) => acc.toSorted().concat(x), [] as number[]);

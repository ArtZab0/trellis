export const a = Math.max(1, 2);
export const b = Reflect.has({ x: 1 }, "x");
export const c = ((): number => {
  const Reflect = { apply: (_f: unknown) => 1 };
  return Reflect.apply(Math.max);
})();

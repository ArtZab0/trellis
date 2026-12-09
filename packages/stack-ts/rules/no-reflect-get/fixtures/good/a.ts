export const a = { x: 1 }.x;
export const b = Reflect.has({ x: 1 }, "x");
export const c = ((): number => {
  const Reflect = { get: (_o: unknown, _k: string) => 1 };
  return Reflect.get({}, "x");
})();

export function* g(x: number): Generator<number> {
  if (x < 0) throw new Error("negative");
  yield x;
}

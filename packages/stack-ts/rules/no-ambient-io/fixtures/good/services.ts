import { Clock, Effect, Random } from "effect";

export const stamp = Effect.gen(function* () {
  const ms = yield* Clock.currentTimeMillis;
  const n = yield* Random.next;
  return { ms, n };
});

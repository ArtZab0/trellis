import { Layer, Random } from "effect";

const mulberry32 = (seed: number): (() => number) => {
  const state = { value: seed >>> 0 };

  return () => {
    state.value = (state.value + 0x6d2b79f5) >>> 0;
    const mixed = Math.imul(state.value ^ (state.value >>> 15), state.value | 1);
    const final = mixed ^ (mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61));

    return ((final ^ (final >>> 14)) >>> 0) / 4294967296;
  };
};

/** Effect's `Random`, seeded: the same seed always gives the same sequence. */
export const seededRandomLayer = (seed: number): Layer.Layer<never> => {
  const next = mulberry32(seed);

  return Layer.succeed(Random.Random, {
    nextDoubleUnsafe: next,
    nextIntUnsafe: () => Math.floor(next() * (Number.MAX_SAFE_INTEGER + 1)),
  });
};

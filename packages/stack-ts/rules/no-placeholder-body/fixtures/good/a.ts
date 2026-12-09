import { Effect } from "effect";

// A one-expression no-op callback is a legitimate default, not a stub.
export const noop = (): undefined => undefined;

// An early return inside a block is a guard, not a function whose whole body is a stub.
export const guard = (x: number): number => {
  if (x < 0) {
    return 0;
  }
  return x;
};

export const two = (xs: ReadonlyArray<number>): void => {
  if (xs.length === 0) return;
  console.log(xs);
};

export const build = (): Record<string, string> => ({ a: "b" });

export const failed = Effect.fail("disk is full");

export const err = new Error("unreachable state");

export const todos = ["todo"];

// Domain messages that merely contain the letters are not placeholders.
export const e1 = new Error("todolist");

export const e2 = new Error("mastodon");

export const e3 = Effect.fail("Todo not found");

export const e4 = Effect.fail(`Todo ${String(1)} not found`);

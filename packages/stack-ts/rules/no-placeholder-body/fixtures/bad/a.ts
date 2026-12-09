import { Effect } from "effect";

export function a(): void {
  return;
}

export const b = (): undefined => {
  return undefined;
};

export class C {
  m(): Record<string, string> {
    return {} as Record<string, string>;
  }

  n(): ReadonlyArray<number> {
    return [] as ReadonlyArray<number>;
  }
}

export const d = function (): void {
  return;
};

export const e = Effect.fail("Not implemented");

export const f = Effect.die("TODO: later");

export const g = Effect.dieMessage("todo");

export const h = new Error("not implemented yet");

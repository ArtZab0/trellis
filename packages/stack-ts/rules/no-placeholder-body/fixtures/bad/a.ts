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

  o(): string {
    return null as unknown as string;
  }

  p(): string {
    return undefined as unknown as string;
  }

  q(): string | undefined {
    return undefined as string | undefined;
  }

  r(): { x: number } {
    return {} as unknown as { x: number };
  }
}

export const d = function (): void {
  return;
};

export const e = Effect.fail("Not implemented");

export const f = Effect.die("TODO: later");

export const g = Effect.dieMessage("TODO");

export const h = new Error("not implemented yet");

export const i = Effect.fail(`TODO ${String(1)}`);

export const j = new Error(`not implemented`);

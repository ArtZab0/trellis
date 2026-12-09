/** Adds one. */
export const next = (n: number): number => n + 1;

/** A point. */
export interface Point {
  /** The x coordinate. */
  readonly x: number;
}

/** A counter. */
export class Counter {
  /** Adds one. */
  inc(n: number): number {
    return n + 1;
  }
}

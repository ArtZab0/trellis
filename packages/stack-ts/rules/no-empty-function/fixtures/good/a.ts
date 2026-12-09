export function work(): number {
  return 1;
}

export class Singleton {
  private constructor() {}

  static readonly instance = new Singleton();
}

// The intended no-op form: a named function with a statement (or a returned value) in its body.
// A bare `() => {}` stays flagged on purpose.
export const ignore = (_reason: string): undefined => undefined;

// Parameter properties do the work; the empty body is legitimate.
export class Point {
  constructor(readonly x: number) {}
}

export function work(): number {
  return 1;
}

export class Singleton {
  private constructor() {}

  static readonly instance = new Singleton();
}

// Parameter properties do the work; the empty body is legitimate.
export class Point {
  constructor(readonly x: number) {}
}

export function plain(a: number): number {
  return a;
}

export function branches(a: number, b: number): number {
  if (a > 0) return 1;
  else if (b > 0) return 2;
  return a > b ? a : b;
}

export function loops(xs: number[], o: Record<string, number>): number {
  let n = 0;
  for (let i = 0; i < 3; i++) n += i;
  for (const x of xs) n += x;
  for (const k in o) n += o[k] ?? 0;
  while (n > 100) n -= 1;
  do n += 1;
  while (n < 0);
  return n;
}

export function switches(a: number): string {
  switch (a) {
    case 1:
      return "one";
    case 2:
    case 3:
      return "few";
    default:
      return "many";
  }
}

export function logic(a: boolean, b: boolean, c: number | undefined): number {
  const x = (a && b) || !a;
  let y = c;
  y ||= 1;
  y &&= 2;
  y ??= 3;
  return x ? (c ?? y) : y;
}

export function tries(f: () => void): void {
  try {
    f();
  } catch {
    f();
  } finally {
    f();
  }
}

export function optional(o?: { a?: { b?: () => number } }): number | undefined {
  return o?.a?.b?.();
}

export function defaults(a = 1, { b = 2 }: { b?: number } = {}, [c = 3]: number[] = []): number {
  return a + b + c;
}

export function outer(a: boolean): () => number {
  const inner = (): number => {
    if (a) return 1;
    if (!a) return 2;
    return 3;
  };
  if (a) return inner;
  return () => 0;
}

export class Widget {
  field = (): number => 1;
  other = Math.random() > 0.5 ? 1 : 2;
  static {
    if (Math.random() > 0.5) Widget.prototype.constructor.name;
  }
  constructor(a: boolean, b: boolean) {
    if (a && b) this.field();
  }
  get value(): number {
    return this.other > 1 ? 1 : 2;
  }
  set value(v: number) {
    if (v > 0 && v < 10) this.other = v;
  }
  method(a: number): number {
    return a > 0 ? (a > 1 ? 2 : 1) : 0;
  }
}

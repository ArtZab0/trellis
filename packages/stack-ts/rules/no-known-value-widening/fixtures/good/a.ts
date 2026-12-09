export const a = { x: 1 };
export const b = { x: 1 } satisfies Record<string, number>;
export const c: Record<string, number> = {};
export const n: number = 1;
export const unknownIn = (input: string): unknown => JSON.parse(input);
export interface Owner {
  readonly x: number;
}
export const o: Owner = { x: 1 };

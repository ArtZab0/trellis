export const a: unknown = { x: 1 };
export const b: object = [1, 2];
export const c: Record<string, unknown> = { x: 1 };
export const d: { [key: string]: unknown } = { x: 1 };
export const e = { x: 1 } as unknown;
export const f = (): unknown => {
  return { y: 2 };
};
export class K {
  p: unknown = { z: 1 };
}

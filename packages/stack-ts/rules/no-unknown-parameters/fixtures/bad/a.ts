export const a = (x: unknown): void => void x;
export const b = (x: string | unknown): void => void x;
export function c(first: number, second: unknown): void {
  void first;
  void second;
}
export interface Api {
  run(x: unknown): void;
}

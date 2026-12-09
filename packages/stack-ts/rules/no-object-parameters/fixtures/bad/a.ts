type Anything = object;
export const a = (x: object): void => void x;
export const b = (x: object | null): void => void x;
export const c = (x: Anything): void => void x;
export interface Api {
  run(x: object): void;
}

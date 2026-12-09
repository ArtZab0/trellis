interface User {
  readonly id: string;
}
export const a = (x: User): void => void x;
export const b = (x: { readonly id: string }): void => void x;
export const c = (x: Readonly<Record<string, number>>): void => void x;
export const objectReturn = (): object => ({});

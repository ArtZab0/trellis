export type A = Record<string, unknown>;
export type B = { [key: string]: any };
export type C = Record<string, object>;
export type D = Record<string, {}>;
export type E = { [key: string]: string | unknown };
export type F = { [K in string]: unknown };
export const g = (x: Record<string, unknown>): void => void x;

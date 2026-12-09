export type A = Record<string, number>;
export type B = { [key: string]: string };
export interface Owner {
  readonly id: string;
}
export type C = Record<string, Owner>;
export type D = Readonly<Record<string, ReadonlyArray<string>>>;

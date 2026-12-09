class Base {}
class Box<T> {
  constructor(readonly value: T) {}
}
declare const ns: { Base: typeof Base };
declare const cond: boolean;

export class A extends Base {}
export class B extends ns.Base {}
export class C extends Box<number> {}
export const D = class extends Base {};
export class E extends (cond ? Base : Box) {}

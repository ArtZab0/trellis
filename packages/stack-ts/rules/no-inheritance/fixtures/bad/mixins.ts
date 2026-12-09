declare class Base {}
declare function mixin<T>(b: T): T;
declare function make(): typeof Base;
declare const foo: { bar: () => typeof Base };

export class A extends mixin(Base) {}
export class B extends make() {}
export class C extends foo.bar() {}
export class D extends (make)() {}
export const E = class extends mixin(Base) {};

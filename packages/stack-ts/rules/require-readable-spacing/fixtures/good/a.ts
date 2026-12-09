import { a } from "./a.js";
import { b } from "./b.js";

export const x = a;
export const z = b;

export function f(): number {
  return 1;
}

export const y = f();

export const withCause = (message: string, cause: unknown): Error => new Error(message, { cause });
export const isString = (x: unknown): x is string => typeof x === "string";
export const typed = (x: string): void => void x;
export const list = (x: ReadonlyArray<unknown>): number => x.length;

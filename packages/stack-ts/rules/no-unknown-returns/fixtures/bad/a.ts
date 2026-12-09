type Raw = unknown;
export const a = (): unknown => 1;
export const b = async (): Promise<unknown> => 1;
export const c = (): Raw => 1;
export const d = (): string | unknown => 1;
export interface Api {
  load(): unknown;
}

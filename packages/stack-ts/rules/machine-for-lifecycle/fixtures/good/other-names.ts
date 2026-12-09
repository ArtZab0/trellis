export type Size = "sm" | "md" | "lg";

export type Statuses = "a" | "b" | "c";

export interface Badge {
  readonly kind: "info" | "warn" | "error";
  readonly status: string;
  readonly state: number;
}

export type Mixed = "a" | "b" | Size;
export type Numbers = 1 | 2 | 3;
export type OtherStatus = Size | Statuses | Numbers;

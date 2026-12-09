export type OrderState =
  | "pending"
  | "paid"
  | "shipped";

type UPLOAD_PHASE = "queued" | "running" | "done";

export type { UPLOAD_PHASE };

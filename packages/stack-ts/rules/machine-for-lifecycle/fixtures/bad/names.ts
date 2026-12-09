export type order_status = "open" | "closed" | "void";

export type ORDER_STATUS = "open" | "closed" | "void";

export interface Wrapped {
  readonly "orderStatus": "open" | "closed" | "void";
}

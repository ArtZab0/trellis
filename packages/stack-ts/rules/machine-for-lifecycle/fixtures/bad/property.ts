export interface Job {
  readonly id: string;
  readonly status: "queued" | "running" | "done";
}

export interface Shipment {
  stage?: "packed" | "sent" | "arrived";
  readonly shipmentStep: "a" | "b" | "c";
  readonly "order-status": "open" | "closed" | "void";
}

export type Inline = { lifecycle: "new" | "live" | "retired" };

export declare const open: (job: { step: "one" | "two" | "three" }) => void;

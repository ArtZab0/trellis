export type Status = "on" | "off";

export type Phase =
  | "before"
  | "after";

export interface Toggle {
  readonly state: "on" | "off";
  readonly status: "ok";
}

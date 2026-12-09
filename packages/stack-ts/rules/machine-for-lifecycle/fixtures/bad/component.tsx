export type DialogStatus = "closed" | "opening" | "open";

export interface DialogProps {
  readonly phase: "enter" | "idle" | "exit";
}

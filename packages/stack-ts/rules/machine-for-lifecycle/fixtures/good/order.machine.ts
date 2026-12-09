export const orderMachine = {
  id: "order",
  initial: "pending",
  states: {
    pending: { on: { PAY: "paid" } },
    paid: { on: { SHIP: "shipped" } },
    shipped: { type: "final" },
  },
} as const;

export type OrderStatus = keyof typeof orderMachine.states;

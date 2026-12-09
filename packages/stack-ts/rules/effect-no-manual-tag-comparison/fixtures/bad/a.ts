export const a = (x: { _tag: "A" | "B" }): boolean => x._tag === "A";
export const b = (x: { _tag: "A" | "B" }): number => {
  switch (x._tag) {
    case "A":
      return 1;
    default:
      return 2;
  }
};
export const c = (x: { _tag: string }): boolean => x["_tag"] !== "B";

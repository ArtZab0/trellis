export const plain = { id: 1, ...{ name: "x" } };
export const choose = (flag: boolean, p: object, q: object) => ({ ...(flag ? p : q) });
export const list = (flag: boolean) => [...(flag ? [1] : [])];
export const stepwise = (name: string | undefined) => {
  const out: { id: number; name?: string } = { id: 1 };
  if (name !== undefined) out.name = name;
  return out;
};

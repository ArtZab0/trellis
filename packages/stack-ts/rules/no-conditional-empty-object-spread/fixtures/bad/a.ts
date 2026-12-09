export const a = (flag: boolean) => ({ id: 1, ...(flag ? { name: "x" } : {}) });
export const b = (flag: boolean) => ({ id: 1, ...(flag ? {} : { name: "x" }) });

declare const jsx: (tag: string, props: object) => unknown;
declare const jsxs: (tag: string, props: object) => unknown;
declare const jsxDEV: (tag: string, props: object) => unknown;
declare const h: (tag: string) => unknown;

export const all = [jsx("div", {}), jsxs("ul", {}), jsxDEV("b", {}), h("i")];

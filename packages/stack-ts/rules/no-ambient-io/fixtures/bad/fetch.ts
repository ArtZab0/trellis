export const get = (url: string) => fetch(url);

export const viaGlobal = (url: string) => globalThis.fetch(url);

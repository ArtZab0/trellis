export const viaGlobal = (url: string) => globalThis.fetch(url);

export const viaWindow = (url: string) => window.fetch(url);

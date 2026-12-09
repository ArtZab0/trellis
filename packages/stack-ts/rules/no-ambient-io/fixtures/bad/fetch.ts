export const get = (url: string) => fetch(url);

export const alias = fetch;

export const mapped = ["a"].map(fetch);

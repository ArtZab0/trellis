export const fromMs = (ms: number) => new Date(ms);

export const parse = (text: string) => new Date(text).getTime();

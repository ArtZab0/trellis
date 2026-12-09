import { readFileSync } from "node:fs";

export const read = (p: string) => readFileSync(p, "utf8");

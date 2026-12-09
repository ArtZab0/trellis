import { makeFoo } from "./foo.js";
import { makeBar as bar } from "../bar.js";

export const used = [makeFoo, bar];

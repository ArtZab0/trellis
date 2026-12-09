import { vi } from "vitest";

const fn = vi.fn();
vi.spyOn(console, "log");
export const used = fn;

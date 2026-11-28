import { vi } from "vitest";

/** Replace every function in a (nested) object with a vi.fn(), keeping its shape. */
export function deepMock<T extends object>(obj: T): T {
  return Object.fromEntries(
    Object.entries(obj).map(([k, v]) => [
      k,
      typeof v === "function" ? vi.fn() : v && typeof v === "object" ? deepMock(v) : v,
    ]),
  ) as T;
}

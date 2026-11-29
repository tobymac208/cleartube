import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as ApiModule from "./api";
import { api } from "./api";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { reportError, resetErrorReporting } from "./errorReporting";

vi.mock("./api", async (importOriginal) => {
  const mod = await importOriginal<typeof ApiModule>();
  const { deepMock } = await import("./test/apiMock");
  return { ...mod, api: deepMock(mod.api) };
});

const mocked = vi.mocked(api, { deep: true });

beforeEach(() => {
  resetErrorReporting();
  mocked.reportError.mockResolvedValue(undefined);
  window.history.replaceState(null, "", "/reset-password?token=secret");
});
afterEach(() => window.history.replaceState(null, "", "/"));

function Broken(): never {
  throw new TypeError("kaboom");
}

describe("error reporting", () => {
  it("shows a fallback and reports render errors with the path only", () => {
    vi.spyOn(console, "error").mockImplementation(() => {}); // React logs caught errors
    render(
      <ErrorBoundary>
        <Broken />
      </ErrorBoundary>,
    );
    expect(screen.getByRole("heading", { name: "Something went wrong" })).toBeInTheDocument();
    expect(mocked.reportError).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "render",
        name: "TypeError",
        message: "kaboom",
        path: "/reset-password",
      }),
    );
  });

  it("sends each error once and at most five per page", () => {
    reportError("error", new Error("same"));
    reportError("error", new Error("same"));
    for (let i = 0; i < 10; i++) reportError("unhandledrejection", new Error(`e${i}`));
    expect(mocked.reportError).toHaveBeenCalledTimes(5);
  });

  it("copes with thrown values that can't be turned into strings", () => {
    expect(() => reportError("unhandledrejection", Object.create(null))).not.toThrow();
    expect(mocked.reportError).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "unhandledrejection", message: "(unreadable error value)" }),
    );
  });

  it("never throws if reporting fails", () => {
    mocked.reportError.mockRejectedValue(new Error("offline"));
    expect(() => reportError("error", "not even an Error")).not.toThrow();
  });
});

import type { ClientErrorInput } from "@cleartube/shared";
import { api } from "./api";

/** At most this many reports per page load, so a render loop can't flood the server. */
const MAX_REPORTS = 5;
let sent = 0;
const seen = new Set<string>();

/**
 * Send an error to the server, which forwards it to the error tracker. Only the
 * path is included: query strings can hold one-time tokens from emailed links.
 */
export function reportError(kind: ClientErrorInput["kind"], error: unknown): void {
  // Reporting must never cause more errors: anything can be thrown or rejected,
  // including values that throw when converted to a string.
  let payload: ClientErrorInput;
  try {
    const err = error instanceof Error ? error : new Error(String(error));
    payload = {
      kind,
      name: String(err.name).slice(0, 100),
      message: String(err.message).slice(0, 1000) || "(no message)",
      stack: typeof err.stack === "string" ? err.stack.slice(0, 8000) : undefined,
      path: window.location.pathname.slice(0, 300),
    };
  } catch {
    payload = { kind, name: "Error", message: "(unreadable error value)" };
  }
  const key = `${kind}|${payload.name}|${payload.message}`;
  if (sent >= MAX_REPORTS || seen.has(key)) return;
  sent++;
  seen.add(key);
  api.reportError(payload).catch(() => {});
}

/** Report uncaught errors and unhandled promise rejections. */
export function installErrorReporting(): void {
  window.addEventListener("error", (e) => reportError("error", e.error ?? e.message));
  window.addEventListener("unhandledrejection", (e) => reportError("unhandledrejection", e.reason));
}

/** For tests: forget what's been reported. */
export function resetErrorReporting(): void {
  sent = 0;
  seen.clear();
}

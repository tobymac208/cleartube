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
  const err = error instanceof Error ? error : new Error(String(error));
  const key = `${kind}|${err.name}|${err.message}`;
  if (sent >= MAX_REPORTS || seen.has(key)) return;
  sent++;
  seen.add(key);
  void api
    .reportError({
      kind,
      name: err.name.slice(0, 100),
      message: err.message.slice(0, 1000) || "(no message)",
      stack: err.stack?.slice(0, 8000),
      path: window.location.pathname.slice(0, 300),
    })
    .catch(() => {}); // Reporting must never cause more errors.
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

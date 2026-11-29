import { randomUUID } from "node:crypto";
import type { LogFields, Logger } from "./logger";

export interface CapturedError {
  /** Short description, e.g. the log message ("unhandled error"). */
  message: string;
  error?: unknown;
  level?: "error" | "fatal" | "warning";
  /** Where it happened: the API server or a visitor's browser. */
  source?: "server" | "web";
  tags?: Record<string, string>;
  extra?: LogFields;
}

export interface ErrorReporter {
  capture(event: CapturedError): void;
  /** Wait (up to `timeoutMs`) for reports still being sent, e.g. before exiting. */
  flush(timeoutMs?: number): Promise<void>;
}

export const noopReporter: ErrorReporter = {
  capture: () => {},
  flush: () => Promise.resolve(),
};

const MAX_STRING = 2000;
/** Request IDs are UUIDs: kept, so a report can be matched to its log lines. */
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

/**
 * Remove personal data and secrets from text before it leaves the server:
 * query strings and fragments from URLs (password-reset and verification
 * tokens live there), email addresses, and long token-like strings.
 */
export function scrub(text: string): string {
  return text
    .replace(/(\bhttps?:\/\/[^\s"'<>?#]*)[?#][^\s"'<>]*/gi, "$1")
    .replace(/(^|[\s"'(])(\/[^\s"'<>?#]*)\?[^\s"'<>]*/g, "$1$2")
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "[email]")
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, (m) => (UUID.test(m) ? m : "[redacted]"))
    .slice(0, MAX_STRING);
}

function scrubValue(value: unknown, depth = 0): unknown {
  if (typeof value === "string") return scrub(value);
  if (typeof value === "number" || typeof value === "boolean" || value === null) return value;
  if (depth >= 3) return "[…]";
  if (value instanceof Error) return scrub(`${value.name}: ${value.message}`);
  if (Array.isArray(value)) return value.slice(0, 20).map((v) => scrubValue(v, depth + 1));
  if (typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .slice(0, 30)
        .map(([k, v]) => [k, scrubValue(v, depth + 1)]),
    );
  }
  return undefined;
}

interface Frame {
  function?: string;
  filename: string;
  lineno?: number;
  colno?: number;
}

/** Parse V8 ("at fn (file:1:2)") and Firefox/Safari ("fn@file:1:2") stack lines. */
export function parseStack(stack: string | undefined): Frame[] {
  if (!stack) return [];
  const frames: Frame[] = [];
  for (const line of stack.split("\n").slice(0, 50)) {
    const v8 = /^\s*at (?:(.+?) \()?(.+?):(\d+):(\d+)\)?\s*$/.exec(line);
    const gecko = /^\s*(.*?)@(.+?):(\d+):(\d+)\s*$/.exec(line);
    const m = v8 ?? gecko;
    if (!m) continue;
    frames.push({
      function: m[1] || undefined,
      filename: scrub(m[2]!),
      lineno: Number(m[3]),
      colno: Number(m[4]),
    });
  }
  // Sentry expects the oldest call first.
  return frames.reverse();
}

interface Dsn {
  key: string;
  envelopeUrl: string;
}

/** Parse a Sentry-style DSN: https://<key>@<host>[/<path>]/<project>. */
export function parseDsn(dsn: string): Dsn {
  const url = new URL(dsn);
  const parts = url.pathname.split("/").filter(Boolean);
  const project = parts.pop();
  if (!url.username || !project) {
    throw new Error("ERROR_TRACKING_DSN must look like https://<key>@<host>/<project>");
  }
  // The key and error reports must not cross the network in the clear; plain
  // HTTP is only for a tracker on this machine (local development).
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) {
    throw new Error("ERROR_TRACKING_DSN must use https:// (http:// only for localhost)");
  }
  const prefix = parts.length ? `/${parts.join("/")}` : "";
  return {
    key: decodeURIComponent(url.username),
    envelopeUrl: `${url.protocol}//${url.host}${prefix}/api/${project}/envelope/`,
  };
}

export interface ReporterOptions {
  release: string;
  environment: string;
  fetchFn?: typeof fetch;
  now?: () => number;
  /** Most events sent per minute; the rest are dropped (an outage shouldn't flood the tracker). */
  maxPerMinute?: number;
  /** The same error (type, message, top frame) is sent at most once per this window. */
  dedupeMs?: number;
  /** Where to note failures to deliver (never reported themselves, to avoid loops). */
  logger?: Pick<Logger, "warn">;
}

/**
 * Sends errors to any service that accepts Sentry's envelope protocol (Sentry,
 * GlitchTip, Bugsink, ...). No SDK: only what's listed here is sent, scrubbed
 * of personal data. No IP addresses, cookies, request bodies or user details.
 */
export class EnvelopeReporter implements ErrorReporter {
  private readonly dsn: Dsn;
  private readonly fetchFn: typeof fetch;
  private readonly now: () => number;
  private readonly pending = new Set<Promise<void>>();
  private readonly recent = new Map<string, number>();
  private windowStart = 0;
  private sentInWindow = 0;

  constructor(
    dsn: string,
    private readonly opts: ReporterOptions,
  ) {
    this.dsn = parseDsn(dsn);
    this.fetchFn = opts.fetchFn ?? fetch;
    this.now = opts.now ?? Date.now;
  }

  capture(event: CapturedError): void {
    const now = this.now();
    const err = event.error instanceof Error ? event.error : undefined;
    const type = err?.name ?? "Error";
    const value = scrub(err?.message ?? (event.error ? String(event.error) : event.message));
    const frames = parseStack(err?.stack);

    const fingerprint = [
      event.source ?? "server",
      type,
      value.slice(0, 200),
      frames.at(-1)?.filename,
      frames.at(-1)?.lineno,
    ].join("|");
    const last = this.recent.get(fingerprint);
    if (last !== undefined && now - last < (this.opts.dedupeMs ?? 60_000)) return;
    if (now - this.windowStart >= 60_000) {
      this.windowStart = now;
      this.sentInWindow = 0;
    }
    if (this.sentInWindow >= (this.opts.maxPerMinute ?? 30)) return;
    this.sentInWindow++;
    this.recent.set(fingerprint, now);
    if (this.recent.size > 500) this.recent.delete(this.recent.keys().next().value!);

    const eventId = randomUUID().replaceAll("-", "");
    const body = {
      event_id: eventId,
      timestamp: now / 1000,
      platform: event.source === "web" ? "javascript" : "node",
      level: event.level ?? "error",
      logger: event.source ?? "server",
      release: this.opts.release,
      environment: this.opts.environment,
      message: { formatted: scrub(event.message) },
      exception: {
        values: [{ type, value, ...(frames.length ? { stacktrace: { frames } } : {}) }],
      },
      tags: { source: event.source ?? "server", ...event.tags },
      extra: scrubValue(event.extra ?? {}),
    };
    const envelope = [
      JSON.stringify({ event_id: eventId, sent_at: new Date(now).toISOString() }),
      JSON.stringify({ type: "event" }),
      JSON.stringify(body),
    ].join("\n");

    const p = this.fetchFn(this.dsn.envelopeUrl, {
      method: "POST",
      headers: {
        "content-type": "application/x-sentry-envelope",
        "x-sentry-auth": `Sentry sentry_version=7, sentry_key=${this.dsn.key}, sentry_client=cleartube/1.0`,
      },
      body: envelope,
      // A redirect could resend the key and report somewhere unchecked (even
      // over plain HTTP); trackers don't redirect ingestion, so refuse it.
      redirect: "error",
      signal: AbortSignal.timeout(5_000),
    })
      .then((res) => {
        if (!res.ok) this.opts.logger?.warn("error report rejected", { status: res.status });
      })
      .catch((e: unknown) => this.opts.logger?.warn("error report failed", { err: String(e) }))
      .finally(() => this.pending.delete(p));
    this.pending.add(p);
  }

  async flush(timeoutMs = 2_000): Promise<void> {
    await Promise.race([
      Promise.allSettled([...this.pending]),
      new Promise((resolve) => setTimeout(resolve, timeoutMs).unref()),
    ]);
  }
}

/**
 * A logger whose `error` lines are also sent to the error tracker. Everything
 * else (and what's logged) is unchanged.
 */
export function reportingLogger(logger: Logger, reporter: ErrorReporter): Logger {
  return {
    debug: logger.debug,
    info: logger.info,
    warn: logger.warn,
    error(msg, fields = {}) {
      logger.error(msg, fields);
      const { err, ...extra } = fields;
      reporter.capture({ message: msg, error: err, extra });
    },
    child: (fields) =>
      reportingLogger(logger.child(fields), {
        capture: (e) => reporter.capture({ ...e, extra: { ...fields, ...e.extra } }),
        flush: (t) => reporter.flush(t),
      }),
  };
}

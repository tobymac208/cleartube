import { describe, expect, it } from "vitest";
import {
  EnvelopeReporter,
  parseDsn,
  parseStack,
  reportingLogger,
  scrub,
  type CapturedError,
} from "./errors";
import { createLogger } from "./logger";

function fakeTracker() {
  const sent: { url: string; init: RequestInit; headers: Record<string, string>; items: any[] }[] =
    [];
  const fetchFn = (async (url: string, init: RequestInit) => {
    sent.push({
      url,
      init,
      headers: init.headers as Record<string, string>,
      items: String(init.body)
        .split("\n")
        .map((l) => JSON.parse(l)),
    });
    return new Response(null, { status: 200 });
  }) as unknown as typeof fetch;
  return { sent, fetchFn };
}

function reporter(overrides: { now?: () => number; maxPerMinute?: number } = {}) {
  const tracker = fakeTracker();
  const r = new EnvelopeReporter("https://pubkey@errors.example.com/42", {
    release: "abc123",
    environment: "production",
    fetchFn: tracker.fetchFn,
    ...overrides,
  });
  return { r, ...tracker };
}

describe("parseDsn", () => {
  it("builds the envelope URL, keeping any path prefix", () => {
    expect(parseDsn("https://k@o1.ingest.sentry.io/123")).toEqual({
      key: "k",
      envelopeUrl: "https://o1.ingest.sentry.io/api/123/envelope/",
    });
    expect(parseDsn("https://k@glitchtip.example.com/sub/7").envelopeUrl).toBe(
      "https://glitchtip.example.com/sub/api/7/envelope/",
    );
  });

  it("requires HTTPS, allowing plain HTTP only for a tracker on this machine", () => {
    expect(() => parseDsn("http://k@errors.example.com/1")).toThrow(/https/);
    expect(parseDsn("http://k@localhost:8000/1").envelopeUrl).toBe(
      "http://localhost:8000/api/1/envelope/",
    );
    expect(() => parseDsn("http://k@127.0.0.1/1")).not.toThrow();
    expect(() => parseDsn("ftp://k@errors.example.com/1")).toThrow();
  });

  it("rejects DSNs without a key or project", () => {
    expect(() => parseDsn("https://errors.example.com/1")).toThrow();
    expect(() => parseDsn("https://k@errors.example.com/")).toThrow();
  });
});

describe("scrub", () => {
  it("removes query strings, emails and tokens but keeps request ids", () => {
    const out = scrub(
      "GET https://app.example.com/reset-password?token=abc123 failed for ada@example.com " +
        "at /verify-email?token=xyz key=AbCdEfGhIjKlMnOpQrStUvWxYz0123456789 " +
        "req 0d9a6c1e-6f3b-4a6e-9c1a-2b3c4d5e6f70",
    );
    expect(out).not.toMatch(/token|abc123|xyz|ada@|AbCdEf/);
    expect(out).toContain("https://app.example.com/reset-password");
    expect(out).toContain("/verify-email");
    expect(out).toContain("[email]");
    expect(out).toContain("0d9a6c1e-6f3b-4a6e-9c1a-2b3c4d5e6f70");
  });
});

describe("parseStack", () => {
  it("parses V8 and Firefox stacks, oldest call first", () => {
    const v8 =
      "Error: boom\n    at inner (/app/dist/index.js:10:5)\n    at /app/dist/index.js:20:1";
    expect(parseStack(v8)).toEqual([
      { function: undefined, filename: "/app/dist/index.js", lineno: 20, colno: 1 },
      { function: "inner", filename: "/app/dist/index.js", lineno: 10, colno: 5 },
    ]);
    const gecko = "render@https://app.example.com/assets/index-abc.js?v=1:3:9";
    expect(parseStack(gecko)).toEqual([
      {
        function: "render",
        filename: "https://app.example.com/assets/index-abc.js",
        lineno: 3,
        colno: 9,
      },
    ]);
  });
});

describe("EnvelopeReporter", () => {
  it("sends a scrubbed Sentry envelope with release and environment", async () => {
    const { r, sent } = reporter();
    r.capture({
      message: "unhandled error",
      error: new TypeError("cannot read x of ada@example.com"),
      extra: { path: "/api/feed", note: "see /reset-password?token=secret" },
    });
    await r.flush();

    expect(sent).toHaveLength(1);
    const [{ url, init, headers, items }] = sent as [(typeof sent)[0]];
    expect(url).toBe("https://errors.example.com/api/42/envelope/");
    expect(init.redirect).toBe("error");
    expect(headers["x-sentry-auth"]).toContain("sentry_key=pubkey");
    const [header, item, event] = items;
    expect(header.event_id).toBe(event.event_id);
    expect(item).toEqual({ type: "event" });
    expect(event).toMatchObject({
      platform: "node",
      level: "error",
      release: "abc123",
      environment: "production",
      message: { formatted: "unhandled error" },
      tags: { source: "server" },
      extra: { path: "/api/feed", note: "see /reset-password" },
    });
    expect(event.exception.values[0]).toMatchObject({
      type: "TypeError",
      value: "cannot read x of [email]",
    });
    expect(event.exception.values[0].stacktrace.frames.length).toBeGreaterThan(0);
    expect(JSON.stringify(event)).not.toMatch(/ada@|secret|"user"|"request"/);
  });

  it("sends the same error once per minute, and at most maxPerMinute errors", async () => {
    let now = 0;
    const { r, sent } = reporter({ now: () => now, maxPerMinute: 3 });
    const boom: CapturedError = { message: "x", error: new Error("same") };
    r.capture(boom);
    r.capture(boom);
    for (let i = 0; i < 5; i++) r.capture({ message: "x", error: new Error(`e${i}`) });
    await r.flush();
    expect(sent).toHaveLength(3);

    now += 61_000;
    r.capture(boom);
    await r.flush();
    expect(sent).toHaveLength(4);
  });

  it("never throws when the tracker is down", async () => {
    const warnings: unknown[] = [];
    const r = new EnvelopeReporter("https://k@errors.example.com/1", {
      release: "r",
      environment: "test",
      fetchFn: (() => Promise.reject(new Error("offline"))) as unknown as typeof fetch,
      logger: { warn: (...args: unknown[]) => warnings.push(args) },
    });
    r.capture({ message: "x" });
    await r.flush();
    expect(warnings).toHaveLength(1);
  });
});

describe("reportingLogger", () => {
  it("reports error lines (with child fields) but not warnings", () => {
    const captured: CapturedError[] = [];
    const lines: string[] = [];
    const logger = reportingLogger(createLogger({ write: (l) => lines.push(l) }), {
      capture: (e) => captured.push(e),
      flush: () => Promise.resolve(),
    });
    logger.warn("just a warning");
    const err = new Error("db locked");
    logger.child({ job: "refresh" }).error("refresh failed", { err, topicId: "cars" });

    expect(lines).toHaveLength(2);
    expect(captured).toEqual([
      { message: "refresh failed", error: err, extra: { job: "refresh", topicId: "cars" } },
    ]);
  });
});

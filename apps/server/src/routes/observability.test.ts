import { describe, expect, it } from "vitest";
import type { CapturedError, ErrorReporter } from "../errors";
import { FakeProvider, makeTestApp } from "../test/harness";

function recordingReporter() {
  const captured: CapturedError[] = [];
  const reporter: ErrorReporter = {
    capture: (e) => captured.push(e),
    flush: () => Promise.resolve(),
  };
  return { captured, reporter };
}

describe("health", () => {
  it("reports ok with each check, the release and content source", async () => {
    const t = makeTestApp();
    const res = await t.request("GET", "/api/health");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      ok: true,
      release: "test",
      contentSource: "fake",
      checks: { database: "ok", content: "ok", quota: "ok" },
      warnings: [],
    });
  });

  it("returns 503 when the database is unusable", async () => {
    const t = makeTestApp();
    t.db.close();
    const res = await t.app.request("/api/health");
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({
      ok: false,
      checks: { database: "error" },
      warnings: ["database unavailable"],
    });
  });

  it("returns 503 (not 500) when the database fails while reading the quota", async () => {
    const provider = Object.assign(new FakeProvider(), { costPerSearch: 101 });
    const t = makeTestApp({ provider });
    t.db.close();
    const res = await t.app.request("/api/health");
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({
      ok: false,
      checks: { database: "error", quota: "error" },
      warnings: ["database unavailable"],
    });
  });

  it("warns, but stays up, when a followed topic's content is stale", async () => {
    const t = makeTestApp();
    await t.signUp("ada@example.com", ["coding"]);
    await t.request("GET", "/api/feed"); // fetches coding now
    t.setClock(new Date("2026-06-02T12:00:01Z")); // > 2 × 12h later
    const res = await t.request("GET", "/api/health");
    expect(res.status).toBe(200);
    expect(res.body.checks.content).toBe("degraded");
    expect(res.body.warnings[0]).toMatch(/content refresh is behind/);
  });

  it("warns when today's YouTube quota can't pay for another search", async () => {
    const provider = Object.assign(new FakeProvider(), { costPerSearch: 101 });
    const t = makeTestApp({ provider });
    t.db.prepare("INSERT INTO youtube_quota (day, units) VALUES ('2026-06-01', 9950)").run();
    const res = await t.request("GET", "/api/health");
    expect(res.status).toBe(200);
    expect(res.body.checks.quota).toBe("degraded");
  });
});

describe("client errors", () => {
  it("forwards browser errors to the error tracker, tagged as web", async () => {
    const { captured, reporter } = recordingReporter();
    const t = makeTestApp({ reporter });
    const res = await t.request("POST", "/api/client-errors", {
      kind: "render",
      name: "TypeError",
      message: "x is undefined",
      stack: "render@https://app.example.com/assets/index.js:1:2",
      path: "/feed",
    });
    expect(res.status).toBe(204);
    expect(captured).toHaveLength(1);
    expect(captured[0]).toMatchObject({
      message: "browser render",
      source: "web",
      tags: { kind: "render" },
      extra: { path: "/feed" },
    });
    expect((captured[0]!.error as Error).name).toBe("TypeError");
  });

  it("rejects paths with query strings", async () => {
    const { captured, reporter } = recordingReporter();
    const t = makeTestApp({ reporter });
    const withQuery = await t.request("POST", "/api/client-errors", {
      kind: "error",
      message: "x",
      path: "/reset-password?token=secret",
    });
    expect(withQuery.status).toBe(400);
    expect(captured).toHaveLength(0);
  });

  it("is rate limited per IP", async () => {
    const t = makeTestApp({ authRateLimit: { max: 2, windowMs: 60_000 } });
    const post = () => t.request("POST", "/api/client-errors", { kind: "error", message: "x" });
    expect((await post()).status).toBe(204);
    expect((await post()).status).toBe(204);
    expect((await post()).status).toBe(429);
  });
});

describe("terms and privacy agreement", () => {
  it("requires agreeing at sign-up", async () => {
    const t = makeTestApp();
    const r = await t.request("POST", "/api/auth/register", {
      email: "ada@example.com",
      password: "correct horse battery",
      displayName: "Ada",
    });
    expect(r.status).toBe(400);
    expect(JSON.stringify(r.body)).toMatch(/agree to the Terms/);
  });

  it("records agreement at sign-up", async () => {
    const t = makeTestApp();
    const r = await t.signUp();
    expect(r.body.user.termsAccepted).toBe(true);
  });

  it("keeps the feed closed to older accounts until they agree", async () => {
    const t = makeTestApp();
    await t.signUp("ada@example.com", ["coding"]);
    t.db.prepare("UPDATE users SET terms_accepted_at = NULL").run();

    const closed = await t.request("GET", "/api/feed");
    expect(closed.status).toBe(403);
    expect(closed.body.termsRequired).toBe(true);
    expect((await t.request("GET", "/api/auth/me")).body.user.termsAccepted).toBe(false);

    const agreed = await t.request("POST", "/api/me/accept-terms");
    expect(agreed.body.user.termsAccepted).toBe(true);
    expect((await t.request("GET", "/api/feed")).status).toBe(200);
  });
});

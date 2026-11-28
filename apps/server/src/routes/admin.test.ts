import { describe, expect, it } from "vitest";
import { YouTubeProvider } from "../content/youtube";
import { QuotaTracker } from "../content/quota";
import { createLogger } from "../logger";
import { FakeProvider, makeTestApp, rawVideo } from "../test/harness";

type T = ReturnType<typeof makeTestApp>;

/** Sign up and verify an email (admin rights need a verified, listed address). */
async function signUpVerified(t: T, email: string, topics = ["coding"]) {
  t.clearCookies();
  await t.signUp(email, topics);
  await t.request("POST", "/api/auth/email/confirm", { token: t.mailer.tokenFor(email)! });
}

describe("request logging", () => {
  it("logs one line per API request with an id, and returns the id", async () => {
    const lines: string[] = [];
    const t = makeTestApp({ logger: createLogger({ write: (l) => lines.push(l) }) });
    const res = await t.app.request("/api/health?token=secret");
    const id = res.headers.get("x-request-id");
    expect(id).toBeTruthy();
    const entry = lines.map((l) => JSON.parse(l)).find((l) => l.msg === "request");
    expect(entry).toMatchObject({ requestId: id, method: "GET", path: "/api/health", status: 200 });
    // Query strings can carry tokens and are never logged.
    expect(lines.join("\n")).not.toContain("secret");
  });

  it("keeps a well-formed incoming request id and rejects junk", async () => {
    const t = makeTestApp();
    const ok = await t.app.request("/api/health", { headers: { "x-request-id": "abc-123" } });
    expect(ok.headers.get("x-request-id")).toBe("abc-123");
    const bad = await t.app.request("/api/health", { headers: { "x-request-id": "<script>" } });
    expect(bad.headers.get("x-request-id")).not.toBe("<script>");
  });
});

describe("YouTube quota tracking", () => {
  it("records units per request and skips refreshes once the budget is spent", async () => {
    let clock = new Date("2026-06-01T12:00:00Z");
    const t0 = makeTestApp();
    const quota = new QuotaTracker(t0.db, () => clock, 150);
    const fakeFetch = (async (url: URL) =>
      new Response(
        JSON.stringify(
          url.pathname.endsWith("/search")
            ? { items: [{ id: { videoId: "v1" } }] }
            : {
                items: [
                  {
                    id: "v1",
                    snippet: {
                      title: "How gears work in a bike",
                      categoryId: "28",
                      channelTitle: "C",
                    },
                    contentDetails: { duration: "PT40S" },
                    status: { embeddable: true, privacyStatus: "public" },
                  },
                ],
              },
        ),
      )) as unknown as typeof fetch;
    const provider = new YouTubeProvider("KEY", fakeFetch, (u) => quota.record(u));
    const t = makeTestApp({ provider, quota, now: () => clock });
    await t.signUp("ada@example.com", ["coding", "cars"]);
    await t.request("GET", "/api/feed");
    // One topic refreshed (101 units); the second would exceed the 150 budget.
    expect(quota.usedToday()).toBe(101);
    // Quota resets at midnight Pacific time.
    clock = new Date("2026-06-02T08:00:00Z");
    expect(quota.usedToday()).toBe(0);
  });
});

describe("admin access", () => {
  it("needs a listed, verified email", async () => {
    const t = makeTestApp();
    await t.signUp("admin@example.com"); // listed but unverified
    expect((await t.request("GET", "/api/auth/me")).body.user.isAdmin).toBe(false);
    expect((await t.request("GET", "/api/admin/stats")).status).toBe(403);

    await signUpVerified(t, "someone@example.com"); // verified but not listed
    expect((await t.request("GET", "/api/admin/stats")).status).toBe(403);
  });

  it("shows stats to an admin", async () => {
    const t = makeTestApp();
    await signUpVerified(t, "admin@example.com");
    expect((await t.request("GET", "/api/auth/me")).body.user.isAdmin).toBe(true);
    const stats = await t.request("GET", "/api/admin/stats");
    expect(stats.status).toBe(200);
    expect(stats.body).toMatchObject({ users: 1, openReports: 0, quota: { budget: 10_000 } });
  });
});

describe("report review queue", () => {
  /** A viewer reports the first reel they see; returns its id. */
  async function viewerReports(t: T, email: string, reason = "clickbait", note?: string) {
    await signUpVerified(t, email);
    const [v] = (await t.request("GET", "/api/feed")).body.items;
    await t.request("POST", "/api/feed/views", { videoId: v.id });
    await t.request("POST", "/api/feed/reports", { videoId: v.id, reason, note });
    return v.id as string;
  }

  it("lists reported reels with reasons and notes, and removes them for everyone", async () => {
    const t = makeTestApp({ provider: new FakeProvider(2) });
    const id = await viewerReports(t, "a@example.com", "clickbait", "fake title");
    await signUpVerified(t, "admin@example.com");
    const queue = (await t.request("GET", "/api/admin/reports")).body.reports;
    expect(queue).toEqual([
      expect.objectContaining({
        videoId: id,
        count: 1,
        reasons: [{ reason: "clickbait", n: 1 }],
        notes: ["fake title"],
      }),
    ]);

    expect(
      (await t.request("POST", `/api/admin/reports/${id}`, { decision: "removed" })).status,
    ).toBe(204);
    expect((await t.request("GET", "/api/admin/reports")).body.reports).toEqual([]);

    // Hidden for a new viewer even though it had only one report.
    await signUpVerified(t, "b@example.com");
    const ids = (await t.request("GET", "/api/feed")).body.items.map((v: { id: string }) => v.id);
    expect(ids).not.toContain(id);
  });

  it("allowing a reel overrides the report threshold", async () => {
    const t = makeTestApp({ provider: new FakeProvider(1) });
    let id = "";
    for (const e of ["a@example.com", "b@example.com", "c@example.com"]) {
      id = await viewerReports(t, e);
    }
    await signUpVerified(t, "admin@example.com");
    await t.request("POST", `/api/admin/reports/${id}`, { decision: "allowed" });
    await signUpVerified(t, "d@example.com");
    const ids = (await t.request("GET", "/api/feed")).body.items.map((v: { id: string }) => v.id);
    expect(ids).toContain(id);
  });
});

describe("global filter terms", () => {
  it("apply to everyone's feed straight away and can be removed", async () => {
    const provider = new FakeProvider(2);
    provider.extra = [rawVideo("nft-1", { title: "Why NFT art sells" })];
    const t = makeTestApp({ provider });
    await signUpVerified(t, "admin@example.com");
    expect((await t.request("POST", "/api/admin/terms", { term: " NFT " })).status).toBe(204);
    expect((await t.request("GET", "/api/admin/terms")).body.terms).toEqual([
      expect.objectContaining({ term: "nft" }),
    ]);

    await signUpVerified(t, "viewer@example.com");
    let ids = (await t.request("GET", "/api/feed")).body.items.map((v: { id: string }) => v.id);
    expect(ids).not.toContain("nft-1");

    t.clearCookies();
    await t.request("POST", "/api/auth/login", {
      email: "admin@example.com",
      password: "correct horse battery",
    });
    await t.request("DELETE", "/api/admin/terms/nft");
    await signUpVerified(t, "viewer2@example.com");
    ids = (await t.request("GET", "/api/feed")).body.items.map((v: { id: string }) => v.id);
    expect(ids).toContain("nft-1");
  });
});

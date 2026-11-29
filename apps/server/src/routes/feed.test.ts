import { describe, expect, it } from "vitest";
import { FakeProvider, makeTestApp, rawVideo } from "../test/harness";

async function watch(t: ReturnType<typeof makeTestApp>, n: number) {
  let watched = 0;
  while (watched < n) {
    const feed = await t.request("GET", "/api/feed");
    if (feed.body.items.length === 0) break;
    for (const item of feed.body.items) {
      if (watched >= n) break;
      const r = await t.request("POST", "/api/feed/views", { videoId: item.id });
      expect(r.status).toBe(200);
      watched++;
    }
  }
  return watched;
}

describe("interests", () => {
  it("replaces followed topics and rejects unknown ones", async () => {
    const t = makeTestApp();
    await t.signUp("ada@example.com", []);
    const r = await t.request("PUT", "/api/me/interests", { topics: ["coding", "martial-arts"] });
    expect(r.status).toBe(200);
    expect(r.body.user.topics).toEqual(["coding", "martial-arts"]);

    await t.request("PUT", "/api/me/interests", { topics: ["electronics"] });
    expect((await t.request("GET", "/api/auth/me")).body.user.topics).toEqual(["electronics"]);

    expect((await t.request("PUT", "/api/me/interests", { topics: ["gossip"] })).status).toBe(400);
  });
});

describe("feed", () => {
  it("only serves the person's own interests", async () => {
    const t = makeTestApp();
    await t.signUp("ada@example.com", ["coding", "cars"]);
    const feed = await t.request("GET", "/api/feed");
    expect(feed.status).toBe(200);
    expect(feed.body.items.length).toBe(5);
    for (const item of feed.body.items) expect(["coding", "cars"]).toContain(item.topicId);
  });

  it("never serves videos that fail the wellbeing filter", async () => {
    const provider = new FakeProvider(3);
    provider.extra = [
      rawVideo("politics", { title: "Why the election matters" }),
      rawVideo("news", { title: "A calm explainer", categoryId: "25" }),
      rawVideo("doom", { title: "Breaking news from the front" }),
      rawVideo("bait", { title: "You won't believe this one trick" }),
    ];
    const t = makeTestApp({ provider });
    await t.signUp("ada@example.com", ["coding"]);
    const seen = new Set<string>();
    for (let i = 0; i < 3; i++) {
      const feed = await t.request("GET", "/api/feed");
      for (const item of feed.body.items) {
        seen.add(item.id);
        await t.request("POST", "/api/feed/views", { videoId: item.id });
      }
    }
    expect([...seen].some((id) => ["politics", "news", "doom", "bait"].includes(id))).toBe(false);
    expect(seen.size).toBe(3);
  });

  it("enforces the daily limit and resets it at local midnight", async () => {
    const t = makeTestApp();
    await t.signUp("ada@example.com", ["coding", "cars", "chess"]);

    expect(await watch(t, 50)).toBe(50);
    const after = await t.request("GET", "/api/feed");
    expect(after.body).toMatchObject({
      limitReached: true,
      remaining: 0,
      viewedToday: 50,
      items: [],
    });

    // Even a video id obtained earlier can't be counted past the limit.
    const unseen = t.db
      .prepare("SELECT id FROM videos WHERE id NOT IN (SELECT video_id FROM views) LIMIT 1")
      .get() as { id: string };
    const extra = await t.request("POST", "/api/feed/views", { videoId: unseen.id });
    expect(extra.status).toBe(429);
    expect(extra.body.limitReached).toBe(true);

    t.setClock(new Date("2026-06-02T00:00:01Z")); // next UTC day
    const tomorrow = await t.request("GET", "/api/feed");
    expect(tomorrow.body).toMatchObject({ limitReached: false, viewedToday: 0, remaining: 50 });
    expect(tomorrow.body.items.length).toBeGreaterThan(0);
  });

  it("counts a reel once, however many times it's viewed", async () => {
    const t = makeTestApp();
    await t.signUp();
    const [first] = (await t.request("GET", "/api/feed")).body.items;
    await t.request("POST", "/api/feed/views", { videoId: first.id });
    const again = await t.request("POST", "/api/feed/views", { videoId: first.id });
    expect(again.body.viewedToday).toBe(1);
  });

  it("doesn't serve reels the person has already seen", async () => {
    const t = makeTestApp();
    await t.signUp();
    const first = (await t.request("GET", "/api/feed")).body.items.map((v: { id: string }) => v.id);
    for (const id of first) await t.request("POST", "/api/feed/views", { videoId: id });
    const second = (await t.request("GET", "/api/feed")).body.items.map(
      (v: { id: string }) => v.id,
    );
    expect(second.filter((id: string) => first.includes(id))).toEqual([]);
  });

  it("rejects unknown video ids", async () => {
    const t = makeTestApp();
    await t.signUp();
    expect((await t.request("POST", "/api/feed/views", { videoId: "nope" })).status).toBe(404);
  });

  it("serves cached content when YouTube fails, and caches per topic across people", async () => {
    const provider = new FakeProvider();
    const t = makeTestApp({ provider });
    await t.signUp("ada@example.com", ["coding"]);
    await t.request("GET", "/api/feed");
    expect(provider.calls).toEqual(["coding"]);

    t.clearCookies();
    await t.signUp("grace@example.com", ["coding"]);
    await t.request("GET", "/api/feed");
    expect(provider.calls).toEqual(["coding"]); // shared cache, no second search

    provider.fail = true;
    t.setClock(new Date("2026-06-02T06:00:00Z")); // cache expired
    const feed = await t.request("GET", "/api/feed");
    expect(feed.status).toBe(200);
    expect(feed.body.items.length).toBeGreaterThan(0);
  });
});

describe("feedback", () => {
  it("adjusts interest weights within bounds and only for watched reels", async () => {
    const t = makeTestApp();
    await t.signUp("ada@example.com", ["coding"]);
    const [video] = (await t.request("GET", "/api/feed")).body.items;
    expect(
      (await t.request("POST", "/api/feed/feedback", { videoId: video.id, value: 1 })).status,
    ).toBe(404);

    await t.request("POST", "/api/feed/views", { videoId: video.id });
    expect(
      (await t.request("POST", "/api/feed/feedback", { videoId: video.id, value: 1 })).status,
    ).toBe(204);
    const weight = async () =>
      (await t.request("GET", "/api/me/interests")).body.topics[0].weight as number;
    expect(await weight()).toBeCloseTo(1.15);

    // Repeating is a no-op; flipping replaces the earlier vote rather than stacking.
    await t.request("POST", "/api/feed/feedback", { videoId: video.id, value: 1 });
    expect(await weight()).toBeCloseTo(1.15);
    await t.request("POST", "/api/feed/feedback", { videoId: video.id, value: -1 });
    expect(await weight()).toBeCloseTo(0.8);

    const summary = await t.request("GET", "/api/feed/today");
    expect(summary.body).toMatchObject({
      viewedToday: 1,
      helpful: 0,
      byTopic: [{ topicId: "coding", count: 1 }],
    });
  });
});

describe("daily limit settings", () => {
  it("applies a lower limit now but a higher one only from tomorrow", async () => {
    const t = makeTestApp();
    await t.signUp();
    let r = await t.request("PATCH", "/api/me/settings", { dailyLimit: 80 });
    expect(r.body.user).toMatchObject({ dailyLimit: 50, pendingDailyLimit: 80 });
    expect((await t.request("GET", "/api/feed")).body.limit).toBe(50);

    t.setClock(new Date("2026-06-02T09:00:00Z"));
    r = await t.request("GET", "/api/auth/me");
    expect(r.body.user).toMatchObject({ dailyLimit: 80, pendingDailyLimit: null });

    r = await t.request("PATCH", "/api/me/settings", { dailyLimit: 60 });
    expect(r.body.user).toMatchObject({ dailyLimit: 60, pendingDailyLimit: null });

    expect((await t.request("PATCH", "/api/me/settings", { dailyLimit: 500 })).status).toBe(400);
  });

  it("uses the person's time zone for the day boundary", async () => {
    const t = makeTestApp();
    await t.signUp();
    await t.request("PATCH", "/api/me/settings", { timezone: "America/Los_Angeles" });
    await watch(t, 3);
    // 2026-06-02T05:00Z is still June 1 in Los Angeles, so the count carries over.
    t.setClock(new Date("2026-06-02T05:00:00Z"));
    expect((await t.request("GET", "/api/feed")).body.viewedToday).toBe(3);
    t.setClock(new Date("2026-06-02T08:00:00Z"));
    expect((await t.request("GET", "/api/feed")).body.viewedToday).toBe(0);
  });
});

describe("personalisation", () => {
  function setup() {
    const provider = new FakeProvider(2);
    provider.extra = ["bad-1", "bad-2", "bad-3"].map((id) =>
      rawVideo(id, { channelId: "UC-bad", channelTitle: "Bad", tags: ["noise"] }),
    );
    return makeTestApp({ provider });
  }

  async function rate(t: ReturnType<typeof setup>, videoId: string, value: 1 | -1) {
    await t.request("POST", "/api/feed/views", { videoId });
    const r = await t.request("POST", "/api/feed/feedback", { videoId, value });
    expect(r.status).toBe(204);
  }

  it("quietly drops a channel after two 👎", async () => {
    const t = setup();
    await t.signUp("ada@example.com", ["coding"]);
    const first = (await t.request("GET", "/api/feed")).body.items.map((v: any) => v.id);
    expect(first).toContain("bad-3");

    await rate(t, "bad-1", -1);
    await rate(t, "bad-2", -1);
    const next = (await t.request("GET", "/api/feed")).body.items.map((v: any) => v.id);
    expect(next).not.toContain("bad-3");
    expect(next.length).toBeGreaterThan(0);
  });

  it("moves a channel someone found worth it to the front", async () => {
    const t = setup();
    await t.signUp("ada@example.com", ["coding"]);
    await t.request("GET", "/api/feed");
    await rate(t, "bad-1", 1);
    const [top] = (await t.request("GET", "/api/feed")).body.items;
    expect(top.id).toMatch(/^bad-/);
  });

  it("never sends ranking internals to the client", async () => {
    const t = setup();
    await t.signUp("ada@example.com", ["coding"]);
    const [item] = (await t.request("GET", "/api/feed")).body.items;
    for (const key of ["channelKey", "tags", "categoryId", "viewCount", "likeCount"]) {
      expect(item).not.toHaveProperty(key);
    }
  });
});

describe("dropped channels and starvation", () => {
  it("refreshes a topic whose only unseen reels come from dropped channels", async () => {
    const provider = new FakeProvider(0);
    provider.extra = ["bad-1", "bad-2", "bad-3"].map((id) =>
      rawVideo(id, { channelId: "UC-bad", channelTitle: "Bad" }),
    );
    const t = makeTestApp({ provider });
    await t.signUp("ada@example.com", ["coding"]);
    await t.request("GET", "/api/feed");
    for (const videoId of ["bad-1", "bad-2"]) {
      await t.request("POST", "/api/feed/views", { videoId });
      await t.request("POST", "/api/feed/feedback", { videoId, value: -1 });
    }
    const calls = provider.calls.length;

    // Only bad-3 is unseen, and its channel is dropped: the topic counts as
    // starved, so the catalog fetches more once minRefreshMs has passed.
    t.setClock(new Date("2026-06-01T14:00:00Z"));
    const feed = await t.request("GET", "/api/feed");
    expect(feed.body.items).toEqual([]);
    expect(provider.calls.length).toBe(calls + 1);
  });
});

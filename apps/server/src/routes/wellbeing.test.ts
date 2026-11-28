import { describe, expect, it } from "vitest";
import { FakeProvider, makeTestApp, rawVideo } from "../test/harness";

type T = ReturnType<typeof makeTestApp>;

async function firstReel(t: T): Promise<string> {
  const feed = await t.request("GET", "/api/feed");
  const id = feed.body.items[0].id as string;
  await t.request("POST", "/api/feed/views", { videoId: id });
  return id;
}

describe("quiet hours", () => {
  it("closes the feed during quiet hours and reopens after", async () => {
    const t = makeTestApp(); // clock: 2026-06-01T12:00Z
    await t.signUp();
    const r = await t.request("PATCH", "/api/me/settings", {
      quietHours: { start: "22:00", end: "07:00" },
    });
    expect(r.body.user.quietHours).toEqual({ start: "22:00", end: "07:00" });

    const [id] = (await t.request("GET", "/api/feed")).body.items.map((v: { id: string }) => v.id);

    t.setClock(new Date("2026-06-01T23:30:00Z"));
    const closed = await t.request("GET", "/api/feed");
    expect(closed.body).toMatchObject({ quiet: true, items: [] });
    // A reel fetched earlier can't be watched during quiet hours either.
    const view = await t.request("POST", "/api/feed/views", { videoId: id });
    expect(view.status).toBe(403);
    expect(view.body.quiet).toBe(true);

    t.setClock(new Date("2026-06-02T07:00:00Z"));
    const open = await t.request("GET", "/api/feed");
    expect(open.body.quiet).toBe(false);
    expect(open.body.items.length).toBeGreaterThan(0);
  });

  it("follows the person's time zone", async () => {
    const t = makeTestApp();
    await t.signUp();
    await t.request("PATCH", "/api/me/settings", {
      timezone: "Asia/Tokyo",
      quietHours: { start: "22:00", end: "07:00" },
    });
    // 13:30 UTC is 22:30 in Tokyo.
    t.setClock(new Date("2026-06-01T13:30:00Z"));
    expect((await t.request("GET", "/api/feed")).body.quiet).toBe(true);
    // 22:30 UTC is 07:30 the next morning in Tokyo.
    t.setClock(new Date("2026-06-01T22:30:00Z"));
    expect((await t.request("GET", "/api/feed")).body.quiet).toBe(false);
  });

  it("can be turned off", async () => {
    const t = makeTestApp();
    await t.signUp();
    await t.request("PATCH", "/api/me/settings", { quietHours: { start: "11:00", end: "13:00" } });
    expect((await t.request("GET", "/api/feed")).body.quiet).toBe(true);
    const r = await t.request("PATCH", "/api/me/settings", { quietHours: null });
    expect(r.body.user.quietHours).toBeNull();
    expect((await t.request("GET", "/api/feed")).body.quiet).toBe(false);
  });
});

describe("custom blocked words", () => {
  it("removes matching reels from the person's feed only", async () => {
    const provider = new FakeProvider(2);
    provider.extra = [rawVideo("crypto-1", { title: "Crypto wallets explained simply" })];
    const t = makeTestApp({ provider });
    await t.signUp("ada@example.com", ["coding"]);
    const r = await t.request("PATCH", "/api/me/settings", { blockedWords: [" Crypto "] });
    expect(r.body.user.blockedWords).toEqual(["crypto"]);

    const ids = (await t.request("GET", "/api/feed")).body.items.map((v: { id: string }) => v.id);
    expect(ids).not.toContain("crypto-1");
    expect(ids).toHaveLength(2);

    // Someone without that word still sees it.
    t.clearCookies();
    await t.signUp("grace@example.com", ["coding"]);
    const theirs = (await t.request("GET", "/api/feed")).body.items.map(
      (v: { id: string }) => v.id,
    );
    expect(theirs).toContain("crypto-1");
  });
});

describe("break prompt setting", () => {
  it("defaults to every 15 reels and accepts the allowed options", async () => {
    const t = makeTestApp();
    const reg = await t.signUp();
    expect(reg.body.user.breakEvery).toBe(15);
    expect(
      (await t.request("PATCH", "/api/me/settings", { breakEvery: 0 })).body.user.breakEvery,
    ).toBe(0);
    expect((await t.request("PATCH", "/api/me/settings", { breakEvery: 7 })).status).toBe(400);
  });
});

describe("reports", () => {
  it("only accepts reports for watched reels", async () => {
    const t = makeTestApp();
    await t.signUp();
    const [unwatched] = (await t.request("GET", "/api/feed")).body.items;
    expect(
      (await t.request("POST", "/api/feed/reports", { videoId: unwatched.id, reason: "outrage" }))
        .status,
    ).toBe(404);
    expect(
      (await t.request("POST", "/api/feed/reports", { videoId: unwatched.id, reason: "boring" }))
        .status,
    ).toBe(400);
  });

  it("hides a reel for everyone once three different people report it", async () => {
    const provider = new FakeProvider(1);
    const t = makeTestApp({ provider });
    let reported = "";
    for (const email of ["a@example.com", "b@example.com", "c@example.com"]) {
      t.clearCookies();
      await t.signUp(email, ["coding"]);
      const id = await firstReel(t);
      reported ||= id;
      expect(id).toBe(reported);
      const r = await t.request("POST", "/api/feed/reports", {
        videoId: id,
        reason: "clickbait",
        note: "misleading title",
      });
      expect(r.status).toBe(204);
    }
    t.clearCookies();
    await t.signUp("d@example.com", ["coding"]);
    const ids = (await t.request("GET", "/api/feed")).body.items.map((v: { id: string }) => v.id);
    expect(ids).not.toContain(reported);
  });

  it("counts one report per person, however many times they report", async () => {
    const t = makeTestApp();
    await t.signUp();
    const id = await firstReel(t);
    await t.request("POST", "/api/feed/reports", { videoId: id, reason: "outrage" });
    await t.request("POST", "/api/feed/reports", { videoId: id, reason: "politics" });
    const rows = t.db.prepare("SELECT reason FROM reports").all();
    expect(rows).toEqual([{ reason: "politics" }]);
  });
});

describe("weekly reflection", () => {
  it("summarises the last seven local days", async () => {
    const t = makeTestApp();
    await t.signUp("ada@example.com", ["coding"]);
    const first = await firstReel(t);
    await t.request("POST", "/api/feed/feedback", { videoId: first, value: 1 });

    t.setClock(new Date("2026-06-03T12:00:00Z"));
    await firstReel(t);
    await firstReel(t);

    // Eight days after the first view, it falls out of the window.
    t.setClock(new Date("2026-06-08T12:00:00Z"));
    const week = (await t.request("GET", "/api/feed/week")).body;
    expect(week.days).toHaveLength(7);
    expect(week.days[0].day).toBe("2026-06-02");
    expect(week.days[6].day).toBe("2026-06-08");
    expect(week).toMatchObject({ total: 2, activeDays: 1, helpful: 0, worthIt: [] });
    expect(week.byTopic).toEqual([{ topicId: "coding", count: 2 }]);

    t.setClock(new Date("2026-06-07T12:00:00Z"));
    const earlier = (await t.request("GET", "/api/feed/week")).body;
    expect(earlier).toMatchObject({ total: 3, activeDays: 2, helpful: 1 });
    expect(earlier.worthIt.map((v: { id: string }) => v.id)).toEqual([first]);
  });
});

describe("review fixes", () => {
  it("finds permitted reels beyond the first batch of filtered-out ones", async () => {
    const provider = {
      name: "many-blocked",
      search: (topic: { id: string }) =>
        Promise.resolve([
          ...Array.from({ length: 110 }, (_, i) =>
            rawVideo(`${topic.id}-crypto-${i}`, { title: `Crypto news number ${i}` }),
          ),
          ...Array.from({ length: 3 }, (_, i) => rawVideo(`${topic.id}-ok-${i}`)),
        ]),
    };
    const t = makeTestApp({ provider });
    await t.signUp("ada@example.com", ["coding"]);
    await t.request("PATCH", "/api/me/settings", { blockedWords: ["crypto"] });
    const feed = await t.request("GET", "/api/feed");
    expect(feed.body.items.map((v: { id: string }) => v.id).sort()).toEqual([
      "coding-ok-0",
      "coding-ok-1",
      "coding-ok-2",
    ]);
  });

  it("re-checks quiet hours after a slow content refresh", async () => {
    let setClock: (d: Date) => void = () => {};
    const provider = {
      name: "slow",
      search: (topic: { id: string }) => {
        setClock(new Date("2026-06-01T22:00:00Z")); // quiet hours start mid-refresh
        return Promise.resolve([rawVideo(`${topic.id}-1`), rawVideo(`${topic.id}-2`)]);
      },
    };
    const t = makeTestApp({ provider });
    setClock = t.setClock;
    await t.signUp("ada@example.com", ["coding"]);
    await t.request("PATCH", "/api/me/settings", { quietHours: { start: "22:00", end: "07:00" } });
    const feed = await t.request("GET", "/api/feed");
    expect(feed.body).toMatchObject({ quiet: true, items: [] });
  });

  it("keeps the weekly summary inside the displayed seven days", async () => {
    const t = makeTestApp();
    await t.signUp("ada@example.com", ["coding"]);
    await firstReel(t);
    // A view stored under a later day key, as after switching to an earlier time zone.
    t.db
      .prepare(
        "INSERT INTO views (user_id, video_id, topic_id, day, viewed_at) VALUES (1, 'future', 'cars', '2026-06-02', 0)",
      )
      .run();
    const week = (await t.request("GET", "/api/feed/week")).body;
    expect(week.total).toBe(1);
    expect(week.byTopic).toEqual([{ topicId: "coding", count: 1 }]);
  });

  it("won't record a reel that was hidden by reports after being handed out", async () => {
    const t = makeTestApp({ provider: new FakeProvider(1) });
    await t.signUp("d@example.com", ["coding"]);
    const [held] = (await t.request("GET", "/api/feed")).body.items;
    for (const userId of [90, 91, 92]) {
      t.db
        .prepare(
          "INSERT INTO users (id, email, password_hash, display_name) VALUES (?, ?, 'x', 'R')",
        )
        .run(userId, `r${userId}@example.com`);
      t.db
        .prepare(
          "INSERT INTO reports (user_id, video_id, reason, created_at) VALUES (?, ?, 'outrage', 0)",
        )
        .run(userId, held.id);
    }
    const r = await t.request("POST", "/api/feed/views", { videoId: held.id });
    expect(r.status).toBe(410);
    expect(r.body.hidden).toBe(true);
    expect((await t.request("GET", "/api/feed")).body.viewedToday).toBe(0);
  });
});

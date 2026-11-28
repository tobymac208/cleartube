import type { Topic } from "@cleartube/shared";
import { describe, expect, it } from "vitest";
import { Catalog } from "./catalog";
import { Refresher } from "./refresher";
import type { RawVideo, VideoProvider } from "./types";
import { openDb } from "../db";
import { silentLogger } from "../logger";
import { FakeProvider, makeTestApp, rawVideo } from "../test/harness";

function setup(provider: VideoProvider, budget?: { remaining(): number }) {
  let now = Date.parse("2026-06-01T12:00:00Z");
  const db = openDb(":memory:");
  const catalog = new Catalog(db, provider, { cacheMs: 12 * 3600_000, now: () => now, budget });
  const follow = (userId: number, topics: string[]) => {
    db.prepare(
      "INSERT OR IGNORE INTO users (id, email, password_hash, display_name) VALUES (?, ?, 'x', 'U')",
    ).run(userId, `u${userId}@example.com`);
    for (const t of topics) {
      db.prepare("INSERT INTO user_topics (user_id, topic_id) VALUES (?, ?)").run(userId, t);
    }
  };
  return {
    db,
    refresher: new Refresher(db, catalog, silentLogger),
    follow,
    advance: (ms: number) => (now += ms),
  };
}

describe("Refresher", () => {
  it("refreshes followed topics only, most-followed first, and only when stale", async () => {
    const provider = new FakeProvider(2);
    const { refresher, follow, advance } = setup(provider);
    follow(1, ["coding", "cars"]);
    follow(2, ["cars"]);

    expect(await refresher.runOnce()).toEqual(["cars", "coding"]);
    expect(provider.calls).toEqual(["cars", "coding"]);

    advance(60 * 60_000); // 1h: still fresh
    expect(await refresher.runOnce()).toEqual([]);

    advance(12 * 60 * 60_000); // past the 12h cache
    expect(await refresher.runOnce()).toEqual(["cars", "coding"]);
  });

  it("stops at the quota budget, spending it on the most-followed topics", async () => {
    let remaining = 150;
    const provider: VideoProvider = {
      name: "metered",
      costPerSearch: 101,
      search: (_topic: Topic): Promise<RawVideo[]> => {
        remaining -= 101;
        return Promise.resolve([rawVideo(`v-${_topic.id}`)]);
      },
    };
    const { refresher, follow } = setup(provider, { remaining: () => remaining });
    follow(1, ["coding", "chess"]);
    follow(2, ["chess"]);
    expect(await refresher.runOnce()).toEqual(["chess", "coding"]);
    // "coding" was due, but the budget only covered "chess".
    expect(remaining).toBe(49);
  });
});

describe("feed requests don't wait on YouTube", () => {
  it("serve cached reels while a refresh runs in the background", async () => {
    const provider = new FakeProvider(10);
    const t = makeTestApp({ provider });
    await t.signUp("ada@example.com", ["coding"]);
    await t.request("GET", "/api/feed"); // first fill: has to wait

    // Cache expires and YouTube hangs.
    t.setClock(new Date("2026-06-02T06:00:00Z"));
    provider.search = () => new Promise(() => {});
    const started = Date.now();
    const feed = await t.request("GET", "/api/feed");
    expect(feed.status).toBe(200);
    expect(feed.body.items.length).toBeGreaterThan(0);
    expect(Date.now() - started).toBeLessThan(1000);
  });
});

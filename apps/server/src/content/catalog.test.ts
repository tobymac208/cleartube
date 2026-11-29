import { getTopic, type Topic } from "@cleartube/shared";
import { describe, expect, it } from "vitest";
import { openDb, type Db } from "../db";
import { rawVideo } from "../test/harness";
import { Catalog } from "./catalog";
import type { RawVideo, VideoProvider } from "./types";

class RecordingProvider implements VideoProvider {
  readonly name = "recording";
  queries: (readonly string[])[] = [];
  next: RawVideo[] = [];
  search(topic: Topic): Promise<RawVideo[]> {
    this.queries.push(topic.queries);
    return Promise.resolve(this.next);
  }
}

function setup(minLikes = 3) {
  const db = openDb(":memory:");
  const provider = new RecordingProvider();
  let now = 0;
  const catalog = new Catalog(db, provider, {
    cacheMs: 1000,
    now: () => now,
    learnedQueryMinLikes: minLikes,
  });
  return { db, provider, catalog, advance: () => (now += 10_000) };
}

let userSeq = 0;
function like(db: Db, videoId: string, value: 1 | -1 = 1) {
  const userId = ++userSeq;
  db.prepare(
    "INSERT INTO users (id, email, password_hash, display_name) VALUES (?, ?, 'x', 'x')",
  ).run(userId, `u${userId}@example.com`);
  db.prepare("INSERT INTO feedback (user_id, video_id, value, created_at) VALUES (?, ?, ?, ?)").run(
    userId,
    videoId,
    value,
    userId,
  );
}

async function seed(t: ReturnType<typeof setup>, videos: RawVideo[]) {
  t.provider.next = videos;
  await t.catalog.ensureFresh(["martial-arts"]);
  t.advance();
}

const martialArts = getTopic("martial-arts")!;

describe("learned sub-topic queries", () => {
  it("adds tags from 👍 reels to the topic's search rotation", async () => {
    const t = setup();
    await seed(t, [
      rawVideo("v1", { tags: ["Jiu Jitsu", "shorts", "guard pass"] }),
      rawVideo("v2", { tags: ["#jiu jitsu", "Martial Arts"] }),
      rawVideo("v3", { tags: ["jiu jitsu", "guard pass"] }),
      rawVideo("v4", { tags: ["guard pass", "kickboxing", "jiu-jitsu", "jiu jitsu"] }),
      rawVideo("v5", { tags: ["kickboxing"] }),
    ]);
    for (const id of ["v1", "v2", "v3", "v4"]) like(t.db, id);
    like(t.db, "v5", -1);

    expect(t.catalog.learnedQueries(martialArts)).toEqual([
      "jiu jitsu martial arts",
      "guard pass martial arts",
    ]);

    await t.catalog.ensureFresh(["martial-arts"]);
    expect(t.provider.queries.at(-1)).toEqual([
      ...martialArts.queries,
      "jiu jitsu martial arts",
      "guard pass martial arts",
    ]);
  });

  it("counts a reel liked by several people once", async () => {
    const t = setup();
    await seed(t, [
      rawVideo("v1", { tags: ["jiu jitsu"] }),
      rawVideo("v2", { tags: ["jiu jitsu"] }),
    ]);
    for (let i = 0; i < 5; i++) like(t.db, "v1");
    like(t.db, "v2");
    expect(t.catalog.learnedQueries(martialArts)).toEqual([]);

    await seed(t, [rawVideo("v3", { tags: ["jiu jitsu"] })]);
    like(t.db, "v3");
    expect(t.catalog.learnedQueries(martialArts)).toEqual(["jiu jitsu martial arts"]);
  });

  it("needs enough 👍 before learning anything", async () => {
    const t = setup();
    await seed(t, [
      rawVideo("v1", { tags: ["jiu jitsu"] }),
      rawVideo("v2", { tags: ["jiu jitsu"] }),
    ]);
    like(t.db, "v1");
    like(t.db, "v2");
    expect(t.catalog.learnedQueries(martialArts)).toEqual([]);
  });

  it("never learns generic, meaningless or admin-blocked tags", async () => {
    const t = setup(1);
    await seed(t, [
      rawVideo("v1", {
        tags: ["viral", "fyp", "123", "ok", "sparring drills", "wrestling"],
      }),
    ]);
    t.db.prepare("INSERT INTO filter_terms (term, created_at) VALUES ('wrestling', 0)").run();
    like(t.db, "v1");
    expect(t.catalog.learnedQueries(martialArts)).toEqual(["sparring drills martial arts"]);
  });

  it("caps learned queries and orders them by likes, then alphabetically", async () => {
    const t = setup(1);
    await seed(t, [
      rawVideo("v1", { tags: ["delta", "alpha", "charlie", "bravo"] }),
      rawVideo("v2", { tags: ["delta"] }),
    ]);
    like(t.db, "v1");
    like(t.db, "v2");
    expect(t.catalog.learnedQueries(martialArts)).toEqual([
      "delta martial arts",
      "alpha martial arts",
      "bravo martial arts",
    ]);
  });
});

describe("stored metadata", () => {
  it("brings a video found again up to date, keeping a known channel id", async () => {
    const t = setup();
    await seed(t, [rawVideo("v1", { channelId: "UC1", title: "Old title" })]);
    await seed(t, [rawVideo("v1", { title: "New title" })]);
    const [c] = t.catalog.unseenCandidates(999, ["martial-arts"]).get("martial-arts")!;
    expect(c).toMatchObject({ channelKey: "UC1", title: "New title" });
  });

  it("falls back to the channel title for videos without a channel id", async () => {
    const t = setup();
    await seed(t, [rawVideo("v1", { channelTitle: "Dojo" })]);
    const [c] = t.catalog.unseenCandidates(999, ["martial-arts"]).get("martial-arts")!;
    expect(c!.channelKey).toBe("title:Dojo");
  });
});

describe("30-day retention of YouTube data", () => {
  const DAY = 24 * 60 * 60 * 1000;

  function retentionSetup() {
    const db = openDb(":memory:");
    let now = 0;
    const lookups: string[][] = [];
    const current = new Map<string, RawVideo>();
    let budget = 10_000;
    const provider: VideoProvider = {
      name: "lookup",
      costPerLookup: 1,
      search: () => Promise.resolve([...current.values()]),
      lookup: (ids) => {
        lookups.push([...ids]);
        return Promise.resolve(ids.flatMap((id) => current.get(id) ?? []));
      },
    };
    const catalog = new Catalog(db, provider, {
      cacheMs: DAY,
      now: () => now,
      budget: { remaining: () => budget },
    });
    return {
      db,
      catalog,
      lookups,
      current,
      setNow: (ms: number) => (now = ms),
      setBudget: (n: number) => (budget = n),
      ids: () =>
        (db.prepare("SELECT id FROM videos ORDER BY id").all() as { id: string }[]).map(
          (r) => r.id,
        ),
    };
  }

  it("refreshes rated videos after 25 days and deletes ones YouTube no longer returns", async () => {
    const t = retentionSetup();
    for (const id of ["kept", "gone", "unrated"]) t.current.set(id, rawVideo(id, { title: id }));
    await t.catalog.ensureFresh(["martial-arts"]);
    like(t.db, "kept");
    like(t.db, "gone");

    t.current.delete("gone"); // deleted or made private on YouTube
    t.current.set("kept", rawVideo("kept", { title: "Renamed" }));
    t.setNow(26 * DAY);
    expect(await t.catalog.enforceRetention()).toEqual({ refreshed: 1, gone: 1, expired: 0 });
    expect(t.lookups).toEqual([["kept", "gone"]]);
    expect(t.ids()).toEqual(["kept", "unrated"]);
    expect(t.catalog.getVideo("kept")!.title).toBe("Renamed");

    // Unrated videos aren't looked up; nothing refreshed them, so they go at 30 days.
    t.setNow(31 * DAY);
    expect(await t.catalog.enforceRetention()).toEqual({ refreshed: 0, gone: 0, expired: 1 });
    expect(t.ids()).toEqual(["kept"]);
  });

  it("deletes anything older than 30 days when it can't refresh (no quota)", async () => {
    const t = retentionSetup();
    t.current.set("v", rawVideo("v"));
    await t.catalog.ensureFresh(["martial-arts"]);
    like(t.db, "v");
    t.setBudget(0);
    t.setNow(31 * DAY);
    expect(await t.catalog.enforceRetention()).toEqual({ refreshed: 0, gone: 0, expired: 1 });
    expect(t.lookups).toEqual([]);
    expect(t.ids()).toEqual([]);
  });

  it("restarts the clock when a search finds a video again, and leaves demo content alone", async () => {
    const t = retentionSetup();
    t.current.set("v", rawVideo("v"));
    t.current.set("demo", rawVideo("demo", { demo: true }));
    await t.catalog.ensureFresh(["martial-arts"]);
    t.setNow(20 * DAY);
    await t.catalog.ensureFresh(["martial-arts"]); // cache expired: searched again
    t.setNow(45 * DAY); // 45 days after first stored, 25 since found again
    expect((await t.catalog.enforceRetention()).expired).toBe(0);
    t.setNow(51 * DAY);
    expect((await t.catalog.enforceRetention()).expired).toBe(1);
    expect(t.ids()).toEqual(["demo"]);
  });

  it("looks videos up in batches of 50", async () => {
    const t = retentionSetup();
    for (let i = 0; i < 120; i++) {
      const id = `v${String(i).padStart(3, "0")}`;
      t.current.set(id, rawVideo(id));
    }
    await t.catalog.ensureFresh(["martial-arts"]);
    for (const id of t.current.keys()) like(t.db, id);
    t.setNow(26 * DAY);
    expect((await t.catalog.enforceRetention()).refreshed).toBe(120);
    expect(t.lookups.map((b) => b.length)).toEqual([50, 50, 20]);
  });
});

describe("excluded channels", () => {
  it("skips them while filling the pool, so they can't crowd out other channels", async () => {
    const t = setup();
    await seed(t, [
      ...Array.from({ length: 150 }, (_, i) => rawVideo(`bad-${i}`, { channelId: "UC-bad" })),
      rawVideo("good-1", { channelId: "UC-good" }),
      rawVideo("good-2", { channelTitle: "Dojo" }),
    ]);
    const pool = t.catalog
      .unseenCandidates(999, ["martial-arts"], [], new Set(["UC-bad", "title:Nobody"]))
      .get("martial-arts")!;
    expect(pool.map((c) => c.id)).toEqual(["good-1", "good-2"]);
  });
});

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

describe("stored counts", () => {
  it("keeps channel ids and refreshes view and like counts when a video is found again", async () => {
    const t = setup();
    await seed(t, [rawVideo("v1", { channelId: "UC1", viewCount: 10, likeCount: 1 })]);
    await seed(t, [rawVideo("v1", { viewCount: 5000, likeCount: 400 })]);
    const [c] = t.catalog.unseenCandidates(999, ["martial-arts"]).get("martial-arts")!;
    expect(c).toMatchObject({ channelKey: "UC1", viewCount: 5000, likeCount: 400 });
  });

  it("falls back to the channel title for videos without a channel id", async () => {
    const t = setup();
    await seed(t, [rawVideo("v1", { channelTitle: "Dojo" })]);
    const [c] = t.catalog.unseenCandidates(999, ["martial-arts"]).get("martial-arts")!;
    expect(c!.channelKey).toBe("title:Dojo");
  });

  it("stores counts as last fetched, even when they're now hidden", async () => {
    const t = setup();
    await seed(t, [rawVideo("v1", { channelId: "UC1", viewCount: 5000, likeCount: 400 })]);
    await seed(t, [rawVideo("v1", { viewCount: 6000, likeCount: null })]);
    const [c] = t.catalog.unseenCandidates(999, ["martial-arts"]).get("martial-arts")!;
    expect(c).toMatchObject({ channelKey: "UC1", viewCount: 6000, likeCount: null });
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

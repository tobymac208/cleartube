import type { TopicId, Video } from "@cleartube/shared";
import { describe, expect, it } from "vitest";
import { rankFeed } from "./ranker";

function vids(topicId: TopicId, n: number): Video[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `${topicId}-${i}`,
    topicId,
    title: "",
    channelTitle: "",
    thumbnailUrl: "",
    durationSeconds: null,
    publishedAt: null,
    demo: false,
  }));
}

function seeded(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 2 ** 32;
    return seed / 2 ** 32;
  };
}

describe("rankFeed", () => {
  it("returns at most `count` items and stops when pools are empty", () => {
    const pools = new Map([["coding", vids("coding", 3)]] as const);
    expect(rankFeed(pools, new Map(), 10)).toHaveLength(3);
    expect(rankFeed(pools, new Map(), 2)).toHaveLength(2);
  });

  it("never repeats a topic more than twice in a row when others exist", () => {
    const pools = new Map<TopicId, Video[]>([
      ["coding", vids("coding", 50)],
      ["cars", vids("cars", 50)],
    ]);
    const weights = new Map<TopicId, number>([
      ["coding", 3],
      ["cars", 0.25],
    ]);
    const out = rankFeed(pools, weights, 40, seeded(1));
    for (let i = 2; i < out.length; i++) {
      const run = [out[i - 2]!.topicId, out[i - 1]!.topicId, out[i]!.topicId];
      expect(new Set(run).size).toBeGreaterThan(1);
    }
  });

  it("favours higher-weighted topics", () => {
    const pools = new Map<TopicId, Video[]>([
      ["coding", vids("coding", 500)],
      ["cars", vids("cars", 500)],
      ["chess", vids("chess", 500)],
    ]);
    const weights = new Map<TopicId, number>([
      ["coding", 3],
      ["cars", 1],
      ["chess", 0.25],
    ]);
    const out = rankFeed(pools, weights, 300, seeded(42));
    const count = (t: TopicId) => out.filter((v) => v.topicId === t).length;
    expect(count("coding")).toBeGreaterThan(count("cars"));
    expect(count("cars")).toBeGreaterThan(count("chess"));
    expect(count("chess")).toBeGreaterThan(0);
  });

  it("keeps each topic's own order", () => {
    const pools = new Map<TopicId, Video[]>([["coding", vids("coding", 5)]]);
    expect(rankFeed(pools, new Map(), 5).map((v) => v.id)).toEqual(
      vids("coding", 5).map((v) => v.id),
    );
  });
});

import type { TopicId } from "@cleartube/shared";
import { describe, expect, it } from "vitest";
import { rankFeed } from "./ranker";
import {
  EMPTY_SIGNALS,
  isChannelDropped,
  likeRatioScore,
  normaliseTag,
  personalisePools,
  toPublicVideo,
  type Candidate,
  type Signals,
  type Votes,
} from "./scoring";

function cand(id: string, overrides: Partial<Candidate> = {}): Candidate {
  return {
    id,
    topicId: "martial-arts",
    title: id,
    channelTitle: "Channel",
    thumbnailUrl: "",
    durationSeconds: 30,
    publishedAt: null,
    demo: false,
    channelKey: "UC-neutral",
    tags: [],
    categoryId: null,
    viewCount: null,
    likeCount: null,
    ...overrides,
  };
}

function signals(overrides: Partial<Signals>): Signals {
  return { ...EMPTY_SIGNALS, ...overrides };
}

const votes = (entries: [string, Votes][]) => new Map(entries);

/** Order of ids after personalising a single topic's pool. */
function order(pool: Candidate[], s: Signals): string[] {
  const topic = pool[0]?.topicId ?? "martial-arts";
  return personalisePools(new Map([[topic, pool]]), s)
    .get(topic)!
    .map((c) => c.id);
}

describe("personalisePools: neutral", () => {
  it("keeps the catalog order when there are no signals", () => {
    const pool = ["a", "b", "c", "d"].map((id) => cand(id));
    expect(order(pool, EMPTY_SIGNALS)).toEqual(["a", "b", "c", "d"]);
  });
});

describe("channel signals", () => {
  it("boosts channels the person found worth it", () => {
    const pool = [cand("a"), cand("b", { channelKey: "UC-good" }), cand("c")];
    const s = signals({ channelVotes: votes([["UC-good", { up: 1, down: 0 }]]) });
    expect(order(pool, s)).toEqual(["b", "a", "c"]);
  });

  it("ranks a more-liked channel above a less-liked one", () => {
    const pool = [cand("a", { channelKey: "UC-1" }), cand("b", { channelKey: "UC-3" })];
    const s = signals({
      channelVotes: votes([
        ["UC-1", { up: 1, down: 0 }],
        ["UC-3", { up: 3, down: 0 }],
      ]),
    });
    expect(order(pool, s)).toEqual(["b", "a"]);
  });

  it("demotes a channel after one 👎 but keeps it", () => {
    const pool = [cand("a", { channelKey: "UC-meh" }), cand("b"), cand("c")];
    const s = signals({ channelVotes: votes([["UC-meh", { up: 0, down: 1 }]]) });
    expect(order(pool, s)).toEqual(["b", "c", "a"]);
  });

  it("quietly drops a channel after repeated 👎 that outnumber 👍", () => {
    const pool = [
      cand("a", { channelKey: "UC-no" }),
      cand("b"),
      cand("c", { channelKey: "UC-no" }),
    ];
    const s = signals({ channelVotes: votes([["UC-no", { up: 1, down: 2 }]]) });
    expect(order(pool, s)).toEqual(["b"]);
  });

  it("doesn't drop a channel whose 👍 keep pace with its 👎", () => {
    expect(isChannelDropped({ up: 2, down: 2 })).toBe(false);
    expect(isChannelDropped({ up: 0, down: 1 })).toBe(false);
    expect(isChannelDropped({ up: 0, down: 2 })).toBe(true);
    expect(isChannelDropped(undefined)).toBe(false);
  });

  it("uses everyone's votes as a shared, shrunk channel quality score", () => {
    const pool = [
      cand("a", { channelKey: "UC-panned" }),
      cand("b"),
      cand("c", { channelKey: "UC-loved" }),
    ];
    const s = signals({
      channelQuality: votes([
        ["UC-loved", { up: 20, down: 1 }],
        ["UC-panned", { up: 1, down: 20 }],
      ]),
    });
    expect(order(pool, s)).toEqual(["c", "b", "a"]);
  });

  it("lets the person's own 👍 outweigh a lukewarm crowd", () => {
    const pool = [cand("a", { channelKey: "UC-crowd" }), cand("b", { channelKey: "UC-mine" })];
    const s = signals({
      channelVotes: votes([["UC-mine", { up: 1, down: 0 }]]),
      channelQuality: votes([["UC-crowd", { up: 3, down: 0 }]]),
    });
    expect(order(pool, s)).toEqual(["b", "a"]);
  });
});

describe("sub-topic tags", () => {
  const liked = new Map<TopicId, Map<string, number>>([
    [
      "martial-arts",
      new Map([
        ["jiu jitsu", 3],
        ["guard pass", 1],
      ]),
    ],
  ]);

  it("prefers reels sharing tags with ones the person found worth it", () => {
    const pool = [
      cand("boxing", { tags: ["Boxing"] }),
      cand("guard", { tags: ["guard pass"] }),
      cand("bjj", { tags: ["#Jiu  Jitsu", "guard pass"] }),
    ];
    expect(order(pool, signals({ likedTags: liked }))).toEqual(["bjj", "guard", "boxing"]);
  });

  it("only uses tags liked within the same topic", () => {
    const pool = [
      cand("a", { topicId: "coding" }),
      cand("b", { topicId: "coding", tags: ["jiu jitsu"] }),
    ];
    expect(order(pool, signals({ likedTags: liked }))).toEqual(["a", "b"]);
  });

  it("normalises tags", () => {
    expect(normaliseTag("  ##Jiu   Jitsu ")).toBe("jiu jitsu");
  });
});

describe("evergreen, educational content", () => {
  it("prefers a higher like-to-view ratio", () => {
    const pool = [
      cand("low", { viewCount: 100_000, likeCount: 500 }),
      cand("unknown"),
      cand("high", { viewCount: 100_000, likeCount: 10_000 }),
    ];
    expect(order(pool, EMPTY_SIGNALS)).toEqual(["high", "unknown", "low"]);
  });

  it("ignores ratios from too few views or hidden like counts", () => {
    expect(likeRatioScore(90, 100)).toBe(0);
    expect(likeRatioScore(null, 1_000_000)).toBe(0);
    expect(likeRatioScore(30_000, 1_000_000)).toBeCloseTo(0);
    expect(likeRatioScore(1_000_000, 1_000_000)).toBe(0.5);
    expect(likeRatioScore(0, 1_000_000)).toBe(-0.5);
  });

  it("prefers Education, Science & Technology and Howto categories", () => {
    const pool = [
      cand("gaming", { categoryId: "20" }),
      cand("howto", { categoryId: "26" }),
      cand("none"),
      cand("edu", { categoryId: "27" }),
    ];
    expect(order(pool, EMPTY_SIGNALS)).toEqual(["howto", "edu", "gaming", "none"]);
  });
});

describe("combined", () => {
  it("is deterministic and keeps topic interleaving by weight", () => {
    const pools = new Map<TopicId, Candidate[]>([
      [
        "coding",
        Array.from({ length: 30 }, (_, i) =>
          cand(`c${i}`, { topicId: "coding", categoryId: i % 2 ? "28" : null }),
        ),
      ],
      [
        "cars",
        Array.from({ length: 30 }, (_, i) =>
          cand(`k${i}`, { topicId: "cars", channelKey: i % 3 ? "UC-a" : "UC-b" }),
        ),
      ],
    ]);
    const s = signals({ channelVotes: votes([["UC-b", { up: 2, down: 0 }]]) });
    const run = () =>
      rankFeed(
        personalisePools(pools, s),
        new Map([
          ["coding", 2],
          ["cars", 1],
        ]),
        20,
        seeded(7),
      ).map((c) => c.id);
    expect(run()).toEqual(run());

    const first = personalisePools(pools, s);
    // Educational coding reels first; liked-channel car reels first.
    expect(
      first
        .get("coding")!
        .slice(0, 15)
        .every((c) => c.categoryId === "28"),
    ).toBe(true);
    expect(
      first
        .get("cars")!
        .slice(0, 10)
        .every((c) => c.channelKey === "UC-b"),
    ).toBe(true);
  });

  it("strips internal fields before reaching the client", () => {
    const pub = toPublicVideo(cand("a", { tags: ["x"], viewCount: 5, likeCount: 1 }));
    expect(Object.keys(pub).sort()).toEqual([
      "channelTitle",
      "demo",
      "durationSeconds",
      "id",
      "publishedAt",
      "thumbnailUrl",
      "title",
      "topicId",
    ]);
  });
});

function seeded(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 2 ** 32;
    return seed / 2 ** 32;
  };
}

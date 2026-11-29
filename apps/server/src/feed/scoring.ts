import type { TopicId, Video } from "@cleartube/shared";

/**
 * A video plus the internal fields personalisation needs. Never sent to the
 * client: use {@link toPublicVideo} before responding.
 */
export interface Candidate extends Video {
  /** Channel id, or `title:<channel title>` for videos stored without one. */
  channelKey: string;
  tags: readonly string[];
  categoryId: string | null;
  viewCount: number | null;
  likeCount: number | null;
}

export interface Votes {
  up: number;
  down: number;
}

/** Everything the scorer knows about a person's (and everyone's) feedback. */
export interface Signals {
  /** This person's 👍/👎 per channel. */
  channelVotes: ReadonlyMap<string, Votes>;
  /** How often each (normalised) tag appeared on reels this person found worth it, per topic. */
  likedTags: ReadonlyMap<TopicId, ReadonlyMap<string, number>>;
  /** Everyone's 👍/👎 per channel, for a shared quality score. */
  channelQuality: ReadonlyMap<string, Votes>;
}

export const EMPTY_SIGNALS: Signals = {
  channelVotes: new Map(),
  likedTags: new Map(),
  channelQuality: new Map(),
};

/** YouTube categories that tend to hold evergreen, educational content. */
export const EDUCATIONAL_CATEGORIES: ReadonlySet<string> = new Set([
  "26", // Howto & Style
  "27", // Education
  "28", // Science & Technology
]);

/** A like-to-view ratio around this is ordinary for Shorts; above it is a good sign. */
export const TYPICAL_LIKE_RATIO = 0.03;
/** Below this many views, a like ratio is too noisy to mean anything. */
export const MIN_VIEWS_FOR_RATIO = 1000;
/** Prior votes the shared channel score shrinks towards zero with. */
const QUALITY_PRIOR = 5;

const clamp = (x: number, lo: number, hi: number) => Math.min(Math.max(x, lo), hi);

/**
 * Two or more 👎 that outnumber the 👍 means the person doesn't want this
 * channel: its reels are quietly left out. One 👎 only demotes it.
 */
export function isChannelDropped(votes: Votes | undefined): boolean {
  return !!votes && votes.down >= 2 && votes.down > votes.up;
}

/** +0.5 per net 👍 (up to +1.5), −0.5 per net 👎 (down to −1). */
export function channelAffinity(votes: Votes | undefined): number {
  return votes ? clamp((votes.up - votes.down) * 0.5, -1, 1.5) : 0;
}

/** Up to +1 for sharing tags with reels the person found worth it in this topic. */
export function tagAffinity(
  tags: readonly string[],
  liked: ReadonlyMap<string, number> | undefined,
): number {
  if (!liked || liked.size === 0) return 0;
  let score = 0;
  for (const tag of new Set(tags.map(normaliseTag))) {
    score += Math.min(liked.get(tag) ?? 0, 3) * 0.15;
  }
  return Math.min(score, 1);
}

/** −0.5…+0.5 from the like-to-view ratio, log-scaled around the typical ratio. */
export function likeRatioScore(likes: number | null, views: number | null): number {
  if (likes === null || views === null || views < MIN_VIEWS_FOR_RATIO) return 0;
  const ratio = Math.max(likes / views, 1e-6);
  return clamp(Math.log2(ratio / TYPICAL_LIKE_RATIO), -1, 1) * 0.5;
}

/** −0.75…+0.75 from everyone's votes on the channel, shrunk towards 0 when there are few. */
export function channelQualityScore(votes: Votes | undefined): number {
  if (!votes) return 0;
  return ((votes.up - votes.down) / (votes.up + votes.down + QUALITY_PRIOR)) * 0.75;
}

export function educationalScore(categoryId: string | null): number {
  return categoryId !== null && EDUCATIONAL_CATEGORIES.has(categoryId) ? 0.25 : 0;
}

export function scoreCandidate(c: Candidate, s: Signals): number {
  return (
    channelAffinity(s.channelVotes.get(c.channelKey)) +
    tagAffinity(c.tags, s.likedTags.get(c.topicId)) +
    channelQualityScore(s.channelQuality.get(c.channelKey)) +
    likeRatioScore(c.likeCount, c.viewCount) +
    educationalScore(c.categoryId)
  );
}

/**
 * Drop channels the person doesn't want, then order each topic's candidates by
 * score. The sort is stable, so equal scores keep the catalog's order (newest
 * first). Pure and deterministic.
 */
export function personalisePools(
  pools: ReadonlyMap<TopicId, readonly Candidate[]>,
  signals: Signals,
): Map<TopicId, Candidate[]> {
  const out = new Map<TopicId, Candidate[]>();
  for (const [topicId, pool] of pools) {
    const scored = pool
      .filter((c) => !isChannelDropped(signals.channelVotes.get(c.channelKey)))
      .map((c) => ({ c, score: scoreCandidate(c, signals) }));
    scored.sort((a, b) => b.score - a.score);
    out.set(
      topicId,
      scored.map((x) => x.c),
    );
  }
  return out;
}

export function toPublicVideo(c: Candidate): Video {
  return {
    id: c.id,
    topicId: c.topicId,
    title: c.title,
    channelTitle: c.channelTitle,
    thumbnailUrl: c.thumbnailUrl,
    durationSeconds: c.durationSeconds,
    publishedAt: c.publishedAt,
    demo: c.demo,
  };
}

/** Tags that say nothing about a sub-topic. */
const GENERIC_TAGS = new Set([
  "short",
  "shorts",
  "youtube shorts",
  "youtubeshorts",
  "ytshorts",
  "shortsvideo",
  "shorts video",
  "viral",
  "trending",
  "fyp",
  "foryou",
  "for you",
  "subscribe",
  "video",
  "youtube",
  "tiktok",
  "reels",
]);

/** Lower-case, trim, drop a leading `#` and collapse whitespace. */
export function normaliseTag(tag: string): string {
  return tag.trim().replace(/^#+/, "").replace(/\s+/g, " ").toLowerCase();
}

export function isGenericTag(tag: string): boolean {
  return GENERIC_TAGS.has(normaliseTag(tag));
}

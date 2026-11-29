import {
  assessVideo,
  getTopic,
  REPORT_HIDE_THRESHOLD,
  type Topic,
  type TopicId,
  type Video,
} from "@cleartube/shared";
import type { Db } from "../db";
import { isGenericTag, normaliseTag, type Candidate } from "../feed/scoring";
import { silentLogger, type Logger } from "../logger";
import type { RawVideo, VideoProvider } from "./types";

interface VideoRow {
  id: string;
  topic_id: TopicId;
  title: string;
  description: string;
  tags: string;
  category_id: string | null;
  channel_title: string;
  channel_id: string | null;
  thumbnail_url: string;
  duration_seconds: number | null;
  published_at: string | null;
  view_count: number | null;
  like_count: number | null;
  demo: number;
}

export interface CatalogOptions {
  /** How long a topic's results are reused before searching again. */
  cacheMs: number;
  /** A topic someone has run out of can be refreshed early, but not more often than this. */
  minRefreshMs?: number;
  now?: () => number;
  logger?: Logger;
  /** Remaining quota; refreshes that would exceed it are skipped. */
  budget?: { remaining(): number };
  /** 👍 reels a tag must appear on (across everyone) before it becomes a search query. */
  learnedQueryMinLikes?: number;
}

/** Max unseen candidates read per topic when building a feed. */
const POOL_SIZE = 100;
/** At most this many learned sub-topic queries are added to a topic's rotation. */
export const MAX_LEARNED_QUERIES = 3;
/** 👍 reels considered when learning sub-topic queries (most recent first). */
const LEARNING_WINDOW = 500;

function passesFilter(
  v: {
    title: string;
    description: string;
    tags: string[];
    categoryId?: string | null;
  },
  customTerms?: readonly string[],
) {
  return assessVideo({
    title: v.title,
    description: v.description,
    tags: v.tags,
    categoryId: v.categoryId ?? undefined,
    customTerms,
  }).allowed;
}

/**
 * A shared, filtered cache of candidate videos per topic. Content is fetched once
 * per topic for everyone (not per person), which keeps the YouTube quota bounded.
 */
export class Catalog {
  private readonly inFlight = new Map<TopicId, Promise<void>>();
  private readonly now: () => number;
  private readonly minRefreshMs: number;
  private readonly logger: Logger;

  constructor(
    private readonly db: Db,
    private readonly provider: VideoProvider,
    private readonly opts: CatalogOptions,
  ) {
    this.now = opts.now ?? Date.now;
    this.minRefreshMs = opts.minRefreshMs ?? 60 * 60 * 1000;
    this.logger = opts.logger ?? silentLogger;
  }

  /**
   * Refresh topics whose cache has expired, plus `starved` topics (no unseen
   * candidates for the requesting person) once minRefreshMs has passed. Provider
   * errors are logged and stale content keeps being served.
   */
  async ensureFresh(
    topicIds: TopicId[],
    starved: ReadonlySet<TopicId> = new Set(),
  ): Promise<TopicId[]> {
    const now = this.now();
    const due = topicIds.filter((id) => {
      const row = this.db
        .prepare("SELECT fetched_at FROM topic_fetches WHERE topic_id = ?")
        .get(id) as { fetched_at: number } | undefined;
      if (!row) return true;
      const age = now - row.fetched_at;
      return age >= this.opts.cacheMs || (starved.has(id) && age >= this.minRefreshMs);
    });
    await Promise.all(due.map((id) => this.refresh(id)));
    return due;
  }

  private refresh(topicId: TopicId): Promise<void> {
    const existing = this.inFlight.get(topicId);
    if (existing) return existing;
    const p = this.doRefresh(topicId)
      .catch((err: unknown) => this.logger.error("content refresh failed", { topicId, err }))
      .finally(() => this.inFlight.delete(topicId));
    this.inFlight.set(topicId, p);
    return p;
  }

  private async doRefresh(topicId: TopicId): Promise<void> {
    const topic = getTopic(topicId);
    if (!topic) return;
    const state = this.db
      .prepare("SELECT fetch_count FROM topic_fetches WHERE topic_id = ?")
      .get(topicId) as { fetch_count: number } | undefined;
    const attempt = state?.fetch_count ?? 0;

    const cost = this.provider.costPerSearch;
    if (cost && this.opts.budget && this.opts.budget.remaining() < cost) {
      // Keep serving cached content rather than exceeding the daily quota.
      this.logger.warn("youtube quota exhausted, skipping refresh", { topicId });
      return;
    }

    const learned = this.learnedQueries(topic);
    const raw = await this.provider.search(
      learned.length ? { ...topic, queries: [...topic.queries, ...learned] } : topic,
      attempt,
    );
    const now = this.now();
    // Admin terms are applied only when serving, so removing one is fully reversible.
    const kept = raw.filter((v) => passesFilter(v));
    this.store(topicId, kept, now);
    this.logger.info("content refreshed", {
      topicId,
      fetched: raw.length,
      kept: kept.length,
    });
    this.db
      .prepare(
        `INSERT INTO topic_fetches (topic_id, fetched_at, fetch_count) VALUES (?, ?, 1)
         ON CONFLICT(topic_id) DO UPDATE SET fetched_at = excluded.fetched_at, fetch_count = fetch_count + 1`,
      )
      .run(topicId, now);
  }

  /**
   * Sub-topic queries learned from what people found worth it: tags that appear
   * on at least `learnedQueryMinLikes` 👍 reels in this topic (for example
   * "jiu jitsu" within martial arts). Tags must pass the wellbeing filter and
   * admin terms. Most-liked first, ties alphabetical, so the result is stable.
   */
  learnedQueries(topic: Topic): string[] {
    const minLikes = this.opts.learnedQueryMinLikes ?? 3;
    const rows = this.db
      .prepare(
        // One row per video, so several people liking the same reel count once.
        `SELECT v.tags FROM feedback f JOIN videos v ON v.id = f.video_id
         WHERE v.topic_id = ? AND f.value = 1
         GROUP BY v.id ORDER BY MAX(f.created_at) DESC LIMIT ?`,
      )
      .all(topic.id, LEARNING_WINDOW) as { tags: string }[];
    if (rows.length < minLikes) return [];

    const counts = new Map<string, number>();
    for (const r of rows) {
      for (const tag of new Set((JSON.parse(r.tags) as string[]).map(normaliseTag))) {
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
    }
    const known = new Set([
      normaliseTag(topic.id),
      normaliseTag(topic.label),
      ...topic.queries.map(normaliseTag),
    ]);
    const terms = this.globalTerms();
    const label = topic.label.toLowerCase();
    return [...counts]
      .filter(
        ([tag, n]) =>
          n >= minLikes &&
          tag.length >= 3 &&
          tag.length <= 40 &&
          /\p{L}/u.test(tag) &&
          !known.has(tag) &&
          !isGenericTag(tag) &&
          passesFilter({ title: tag, description: "", tags: [] }, terms),
      )
      .sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
      .slice(0, MAX_LEARNED_QUERIES)
      .map(([tag]) =>
        // Keep the search anchored to the topic: "guard pass" → "guard pass martial arts".
        label.split(" ").some((w) => tag.split(" ").includes(w)) ? tag : `${tag} ${label}`,
      );
  }

  private store(topicId: TopicId, videos: RawVideo[], now: number): void {
    // A video found again keeps its topic and position but gets fresh counts
    // (null when they're now hidden). A missing channel id never erases a known one.
    const insert = this.db.prepare(
      `INSERT INTO videos
        (id, topic_id, title, description, tags, category_id, channel_title, channel_id,
         thumbnail_url, duration_seconds, published_at, view_count, like_count, demo, fetched_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         channel_id = COALESCE(excluded.channel_id, channel_id),
         view_count = excluded.view_count,
         like_count = excluded.like_count`,
    );
    for (const v of videos) {
      insert.run(
        v.id,
        topicId,
        v.title,
        v.description,
        JSON.stringify(v.tags),
        v.categoryId ?? null,
        v.channelTitle,
        v.channelId ?? null,
        v.thumbnailUrl,
        v.durationSeconds,
        v.publishedAt,
        v.viewCount ?? null,
        v.likeCount ?? null,
        v.demo ? 1 : 0,
        now,
      );
    }
  }

  /**
   * Unseen, filter-passing candidates per topic for a person, newest first. The
   * filter runs again here so rule changes apply to already-cached videos.
   * Videos from `excludedChannels` (keys from `channelKey`) are skipped while
   * filling the pool, so they don't use up its slots.
   */
  unseenCandidates(
    userId: number,
    topicIds: TopicId[],
    userTerms: readonly string[] = [],
    excludedChannels: ReadonlySet<string> = new Set(),
  ): Map<TopicId, Candidate[]> {
    const customTerms = [...userTerms, ...this.globalTerms()];
    // Also hides videos an admin removed, and videos enough people reported
    // unless an admin reviewed and allowed them.
    const stmt = this.db.prepare(
      `SELECT * FROM videos v
       WHERE v.topic_id = ?
         AND NOT EXISTS (SELECT 1 FROM views w WHERE w.user_id = ? AND w.video_id = v.id)
         AND NOT EXISTS (
           SELECT 1 FROM video_moderation m WHERE m.video_id = v.id AND m.status = 'removed')
         AND (
           (SELECT COUNT(*) FROM reports r WHERE r.video_id = v.id) < ?
           OR EXISTS (
             SELECT 1 FROM video_moderation m WHERE m.video_id = v.id AND m.status = 'allowed'))
       ORDER BY v.fetched_at DESC, v.rowid
       LIMIT ? OFFSET ?`,
    );
    const pools = new Map<TopicId, Candidate[]>();
    for (const topicId of topicIds) {
      // Read in batches so rows rejected by the filter (or custom words) don't
      // crowd out permitted candidates further down.
      const pool: Candidate[] = [];
      for (let offset = 0; pool.length < POOL_SIZE; offset += POOL_SIZE) {
        const rows = stmt.all(
          topicId,
          userId,
          REPORT_HIDE_THRESHOLD,
          POOL_SIZE,
          offset,
        ) as unknown as VideoRow[];
        for (const r of rows) {
          if (excludedChannels.has(channelKey(r.channel_id, r.channel_title))) continue;
          const tags = JSON.parse(r.tags) as string[];
          const ok = passesFilter(
            { title: r.title, description: r.description, tags, categoryId: r.category_id },
            customTerms,
          );
          if (ok && pool.length < POOL_SIZE) pool.push(toCandidate(r, tags));
        }
        if (rows.length < POOL_SIZE) break;
      }
      pools.set(topicId, pool);
    }
    return pools;
  }

  /**
   * True if a video is hidden for everyone: removed by an admin, or reported by
   * enough different people and not allowed on review.
   */
  isHidden(id: string): boolean {
    const decision = this.db
      .prepare("SELECT status FROM video_moderation WHERE video_id = ?")
      .get(id) as { status: "removed" | "allowed" } | undefined;
    if (decision) return decision.status === "removed";
    const { n } = this.db
      .prepare("SELECT COUNT(*) AS n FROM reports WHERE video_id = ?")
      .get(id) as { n: number };
    return n >= REPORT_HIDE_THRESHOLD;
  }

  /** Filter terms added by admins, applied to everyone. */
  globalTerms(): string[] {
    return (this.db.prepare("SELECT term FROM filter_terms").all() as { term: string }[]).map(
      (r) => r.term,
    );
  }

  getVideo(id: string): Video | undefined {
    const row = this.db.prepare("SELECT * FROM videos WHERE id = ?").get(id) as
      VideoRow | undefined;
    return row && toVideo(row);
  }
}

function toVideo(r: VideoRow): Video {
  return {
    id: r.id,
    topicId: r.topic_id,
    title: r.title,
    channelTitle: r.channel_title,
    thumbnailUrl: r.thumbnail_url,
    durationSeconds: r.duration_seconds,
    publishedAt: r.published_at,
    demo: r.demo === 1,
  };
}

function toCandidate(r: VideoRow, tags: string[]): Candidate {
  return {
    ...toVideo(r),
    channelKey: channelKey(r.channel_id, r.channel_title),
    tags,
    categoryId: r.category_id,
    viewCount: r.view_count,
    likeCount: r.like_count,
  };
}

/** Identifies a channel: its id when stored, else its title (older rows, demo content). */
export function channelKey(channelId: string | null, channelTitle: string): string {
  return channelId ?? `title:${channelTitle}`;
}

/** The same key in SQL, for a `videos` row aliased as `v`. */
export const CHANNEL_KEY_SQL = "COALESCE(v.channel_id, 'title:' || v.channel_title)";

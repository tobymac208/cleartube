import {
  dayKey,
  type DailyStatus,
  type FeedResponse,
  type TodaySummary,
  type TopicId,
} from "@cleartube/shared";
import type { Catalog } from "../content/catalog";
import { transaction, type Db } from "../db";
import { effectiveDailyLimit, findUserRow, getUserTopics } from "../users";
import { rankFeed } from "./ranker";

/** How many reels to hand the client at a time. Small on purpose: no infinite prefetch. */
export const BATCH_SIZE = 5;

/** Interest weights move with feedback but stay within these bounds, so no interest disappears. */
export const WEIGHT_MIN = 0.25;
export const WEIGHT_MAX = 3;
const FEEDBACK_DELTA = { 1: 0.15, [-1]: -0.2 } as const;

export class LimitReachedError extends Error {
  constructor(public readonly status: DailyStatus) {
    super("Daily limit reached");
  }
}

export class NotFoundError extends Error {}

export class FeedService {
  constructor(
    private readonly db: Db,
    private readonly catalog: Catalog,
    private readonly now: () => Date,
    private readonly rng: () => number = Math.random,
  ) {}

  private userContext(userId: number) {
    const row = findUserRow(this.db, userId);
    if (!row) throw new NotFoundError("User not found");
    const day = dayKey(this.now(), row.timezone);
    const limit = effectiveDailyLimit(this.db, row, day);
    return { row, day, limit };
  }

  private statusFor(userId: number, day: string, limit: number): DailyStatus {
    const { n } = this.db
      .prepare("SELECT COUNT(*) AS n FROM views WHERE user_id = ? AND day = ?")
      .get(userId, day) as { n: number };
    const remaining = Math.max(limit - n, 0);
    return { day, limit, viewedToday: n, remaining, limitReached: remaining === 0 };
  }

  status(userId: number): DailyStatus {
    const { day, limit } = this.userContext(userId);
    return this.statusFor(userId, day, limit);
  }

  async feed(userId: number): Promise<FeedResponse> {
    const { day, limit } = this.userContext(userId);
    const status = this.statusFor(userId, day, limit);
    if (status.limitReached) return { ...status, items: [], exhausted: false };

    const topics = getUserTopics(this.db, userId);
    const topicIds = topics.map((t) => t.topicId);
    if (topicIds.length === 0) return { ...status, items: [], exhausted: true };

    let pools = this.catalog.unseenCandidates(userId, topicIds);
    const starved = new Set(topicIds.filter((t) => (pools.get(t)?.length ?? 0) === 0));
    await this.catalog.ensureFresh(topicIds, starved);
    pools = this.catalog.unseenCandidates(userId, topicIds);

    const recent = (
      this.db
        .prepare("SELECT topic_id FROM views WHERE user_id = ? ORDER BY viewed_at DESC LIMIT 2")
        .all(userId) as { topic_id: TopicId }[]
    )
      .map((r) => r.topic_id)
      .reverse();

    const items = rankFeed(
      pools,
      new Map(topics.map((t) => [t.topicId, t.weight])),
      Math.min(BATCH_SIZE, status.remaining),
      this.rng,
      recent,
    );
    return { ...status, items, exhausted: items.length === 0 };
  }

  /**
   * Count a reel against today's limit. Idempotent: viewing the same reel again
   * (e.g. after a reload) doesn't use up another slot.
   */
  recordView(userId: number, videoId: string): DailyStatus {
    return transaction(this.db, () => {
      const { day, limit } = this.userContext(userId);
      const video = this.catalog.getVideo(videoId);
      if (!video) throw new NotFoundError("Unknown video");

      const already = this.db
        .prepare("SELECT 1 FROM views WHERE user_id = ? AND video_id = ?")
        .get(userId, videoId);
      const status = this.statusFor(userId, day, limit);
      if (already) return status;
      if (status.limitReached) throw new LimitReachedError(status);

      this.db
        .prepare(
          "INSERT INTO views (user_id, video_id, topic_id, day, viewed_at) VALUES (?, ?, ?, ?, ?)",
        )
        .run(userId, videoId, video.topicId, day, this.now().getTime());
      return this.statusFor(userId, day, limit);
    });
  }

  /** Thumbs up/down on a viewed reel nudges the weight of its topic. */
  feedback(userId: number, videoId: string, value: 1 | -1): void {
    transaction(this.db, () => {
      const view = this.db
        .prepare("SELECT topic_id FROM views WHERE user_id = ? AND video_id = ?")
        .get(userId, videoId) as { topic_id: TopicId } | undefined;
      if (!view) throw new NotFoundError("You can only rate reels you've watched");

      const prev = this.db
        .prepare("SELECT value FROM feedback WHERE user_id = ? AND video_id = ?")
        .get(userId, videoId) as { value: 1 | -1 } | undefined;
      if (prev?.value === value) return;

      this.db
        .prepare(
          `INSERT INTO feedback (user_id, video_id, value, created_at) VALUES (?, ?, ?, ?)
           ON CONFLICT(user_id, video_id) DO UPDATE SET value = excluded.value, created_at = excluded.created_at`,
        )
        .run(userId, videoId, value, this.now().getTime());

      const delta = FEEDBACK_DELTA[value] - (prev ? FEEDBACK_DELTA[prev.value] : 0);
      this.db
        .prepare(
          `UPDATE user_topics SET weight = MIN(MAX(weight + ?, ?), ?)
           WHERE user_id = ? AND topic_id = ?`,
        )
        .run(delta, WEIGHT_MIN, WEIGHT_MAX, userId, view.topic_id);
    });
  }

  today(userId: number): TodaySummary {
    const { day, limit } = this.userContext(userId);
    const byTopic = this.db
      .prepare(
        `SELECT topic_id AS topicId, COUNT(*) AS count FROM views
         WHERE user_id = ? AND day = ? GROUP BY topic_id ORDER BY count DESC`,
      )
      .all(userId, day) as { topicId: TopicId; count: number }[];
    const { helpful } = this.db
      .prepare(
        `SELECT COUNT(*) AS helpful FROM feedback f
         JOIN views v ON v.user_id = f.user_id AND v.video_id = f.video_id
         WHERE f.user_id = ? AND v.day = ? AND f.value = 1`,
      )
      .get(userId, day) as { helpful: number };
    return { ...this.statusFor(userId, day, limit), byTopic, helpful };
  }
}

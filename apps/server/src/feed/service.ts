import {
  addDays,
  dayKey,
  inQuietHours,
  type ReportReason,
  type WeekSummary,
  type DailyStatus,
  type FeedResponse,
  type TodaySummary,
  type TopicId,
} from "@cleartube/shared";
import { CHANNEL_KEY_SQL, type Catalog } from "../content/catalog";
import { transaction, type Db } from "../db";
import {
  blockedWordsOf,
  effectiveDailyLimit,
  findUserRow,
  getUserTopics,
  quietHoursOf,
} from "../users";
import { rankFeed } from "./ranker";
import {
  isChannelDropped,
  normaliseTag,
  personalisePools,
  toPublicVideo,
  type Signals,
  type Votes,
} from "./scoring";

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

/** The video was hidden for everyone (by reports) after it was handed out. */
export class HiddenVideoError extends Error {
  constructor() {
    super("This reel has been removed");
  }
}

/** The feed is closed during the person's quiet hours. */
export class QuietHoursError extends Error {
  constructor() {
    super("It's your quiet hours. The feed opens again later.");
  }
}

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
    const quiet = inQuietHours(this.now(), row.timezone, quietHoursOf(row));
    return { row, day, limit, quiet };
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
    const { row, day, limit, quiet } = this.userContext(userId);
    const status = this.statusFor(userId, day, limit);
    if (status.limitReached) return { ...status, items: [], exhausted: false, quiet };
    if (quiet) return { ...status, items: [], exhausted: false, quiet };

    const topics = getUserTopics(this.db, userId);
    const topicIds = topics.map((t) => t.topicId);
    if (topicIds.length === 0) return { ...status, items: [], exhausted: true, quiet };

    const blocked = blockedWordsOf(row);
    // Dropped channels are left out while reading candidates, so they can't
    // crowd out the rest or hide that a topic has run out.
    const signals = this.signals(userId, topicIds);
    const dropped = new Set(
      [...signals.channelVotes].filter(([, v]) => isChannelDropped(v)).map(([k]) => k),
    );
    let pools = this.catalog.unseenCandidates(userId, topicIds, blocked, dropped);
    const starved = new Set(topicIds.filter((t) => (pools.get(t)?.length ?? 0) === 0));
    if ([...pools.values()].some((p) => p.length > 0)) {
      // There's something to show: refresh in the background rather than make the
      // person wait on YouTube. (Refresh errors are logged inside the catalog.)
      void this.catalog.ensureFresh(topicIds, starved);
    } else {
      // Nothing cached yet for any of their topics (e.g. a brand-new interest).
      await this.catalog.ensureFresh(topicIds, starved);
      pools = this.catalog.unseenCandidates(userId, topicIds, blocked, dropped);
    }
    // Refreshing can take a while; quiet hours may have started meanwhile.
    if (inQuietHours(this.now(), row.timezone, quietHoursOf(row))) {
      return { ...status, items: [], exhausted: false, quiet: true };
    }

    const recent = (
      this.db
        .prepare("SELECT topic_id FROM views WHERE user_id = ? ORDER BY viewed_at DESC LIMIT 2")
        .all(userId) as { topic_id: TopicId }[]
    )
      .map((r) => r.topic_id)
      .reverse();

    const items = rankFeed(
      personalisePools(pools, signals),
      new Map(topics.map((t) => [t.topicId, t.weight])),
      Math.min(BATCH_SIZE, status.remaining),
      this.rng,
      recent,
    ).map(toPublicVideo);
    return { ...status, items, exhausted: items.length === 0, quiet };
  }

  /** What feedback tells the ranker: see `scoring.ts`. */
  signals(userId: number, topicIds: readonly TopicId[]): Signals {
    const votesByChannel = (rows: unknown[]) =>
      new Map<string, Votes>(
        (rows as { channel: string; up: number; down: number }[]).map((r) => [
          r.channel,
          { up: r.up, down: r.down },
        ]),
      );
    const channelVotesSql = (where: string) =>
      `SELECT ${CHANNEL_KEY_SQL} AS channel,
              SUM(f.value = 1) AS up, SUM(f.value = -1) AS down
       FROM feedback f JOIN videos v ON v.id = f.video_id
       WHERE ${where} GROUP BY channel`;

    const channelVotes = votesByChannel(
      this.db.prepare(channelVotesSql("f.user_id = ?")).all(userId),
    );
    // Only channels that could be shown are worth scoring.
    const placeholders = topicIds.map(() => "?").join(",") || "NULL";
    const channelQuality = votesByChannel(
      this.db
        .prepare(
          channelVotesSql(
            `${CHANNEL_KEY_SQL} IN (SELECT DISTINCT ${CHANNEL_KEY_SQL} FROM videos v
               WHERE v.topic_id IN (${placeholders}))`,
          ),
        )
        .all(...topicIds),
    );

    const likedTags = new Map<TopicId, Map<string, number>>();
    const liked = this.db
      .prepare(
        `SELECT v.topic_id AS topicId, v.tags FROM feedback f JOIN videos v ON v.id = f.video_id
         WHERE f.user_id = ? AND f.value = 1`,
      )
      .all(userId) as { topicId: TopicId; tags: string }[];
    for (const { topicId, tags } of liked) {
      const counts = likedTags.get(topicId) ?? new Map<string, number>();
      for (const tag of new Set((JSON.parse(tags) as string[]).map(normaliseTag))) {
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
      likedTags.set(topicId, counts);
    }
    return { channelVotes, likedTags, channelQuality };
  }

  /**
   * Count a reel against today's limit. Idempotent: viewing the same reel again
   * (e.g. after a reload) doesn't use up another slot.
   */
  recordView(userId: number, videoId: string): DailyStatus {
    return transaction(this.db, () => {
      const { day, limit, quiet } = this.userContext(userId);
      const video = this.catalog.getVideo(videoId);
      if (!video) throw new NotFoundError("Unknown video");
      if (quiet) throw new QuietHoursError();

      const already = this.db
        .prepare("SELECT 1 FROM views WHERE user_id = ? AND video_id = ?")
        .get(userId, videoId);
      const status = this.statusFor(userId, day, limit);
      if (already) return status;
      if (this.catalog.isHidden(videoId)) throw new HiddenVideoError();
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

  /**
   * Report a watched reel. It's hidden for the reporter straight away (it was
   * already seen), and for everyone once REPORT_HIDE_THRESHOLD people report it.
   */
  report(userId: number, videoId: string, reason: ReportReason, note: string | undefined): void {
    const viewed = this.db
      .prepare("SELECT 1 FROM views WHERE user_id = ? AND video_id = ?")
      .get(userId, videoId);
    if (!viewed) throw new NotFoundError("You can only report reels you've watched");
    this.db
      .prepare(
        `INSERT INTO reports (user_id, video_id, reason, note, created_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(user_id, video_id) DO UPDATE SET reason = excluded.reason, note = excluded.note`,
      )
      .run(userId, videoId, reason, note || null, this.now().getTime());
  }

  /** The last seven local days, for the weekly reflection. */
  week(userId: number): WeekSummary {
    const { day } = this.userContext(userId);
    const first = addDays(day, -6);
    // Bounded on both sides: after a time-zone change, stored day keys can be
    // later than "today" and must not leak into the totals.
    const counts = new Map(
      (
        this.db
          .prepare(
            "SELECT day, COUNT(*) AS n FROM views WHERE user_id = ? AND day BETWEEN ? AND ? GROUP BY day",
          )
          .all(userId, first, day) as { day: string; n: number }[]
      ).map((r) => [r.day, r.n]),
    );
    const days = Array.from({ length: 7 }, (_, i) => {
      const d = addDays(first, i);
      return { day: d, count: counts.get(d) ?? 0 };
    });
    const byTopic = this.db
      .prepare(
        `SELECT topic_id AS topicId, COUNT(*) AS count FROM views
         WHERE user_id = ? AND day BETWEEN ? AND ? GROUP BY topic_id ORDER BY count DESC`,
      )
      .all(userId, first, day) as { topicId: TopicId; count: number }[];
    const worthIt = this.db
      .prepare(
        `SELECT v.id, v.title, v.channel_title AS channelTitle, v.topic_id AS topicId
         FROM feedback f
         JOIN views w ON w.user_id = f.user_id AND w.video_id = f.video_id
         JOIN videos v ON v.id = f.video_id
         WHERE f.user_id = ? AND f.value = 1 AND w.day BETWEEN ? AND ?
         ORDER BY f.created_at DESC LIMIT 20`,
      )
      .all(userId, first, day) as WeekSummary["worthIt"];
    const { helpful } = this.db
      .prepare(
        `SELECT COUNT(*) AS helpful FROM feedback f
         JOIN views w ON w.user_id = f.user_id AND w.video_id = f.video_id
         WHERE f.user_id = ? AND f.value = 1 AND w.day BETWEEN ? AND ?`,
      )
      .get(userId, first, day) as { helpful: number };
    return {
      days,
      total: days.reduce((sum, d) => sum + d.count, 0),
      activeDays: days.filter((d) => d.count > 0).length,
      byTopic,
      helpful,
      worthIt,
    };
  }
}

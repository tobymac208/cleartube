import type { TopicId } from "@cleartube/shared";
import type { Db } from "../db";
import type { Logger } from "../logger";
import type { Catalog } from "./catalog";

/**
 * Keeps followed topics fresh in the background, so feed requests are served
 * from cache instead of waiting on YouTube. Topics nobody follows are left
 * alone, which also keeps quota use proportional to what people actually watch.
 */
export class Refresher {
  private timer: NodeJS.Timeout | undefined;
  private running = false;

  constructor(
    private readonly db: Db,
    private readonly catalog: Catalog,
    private readonly logger: Logger,
  ) {}

  /** Followed topics, most-followed first, so a tight quota goes where it helps most. */
  followedTopics(): TopicId[] {
    return (
      this.db
        .prepare(
          `SELECT topic_id, COUNT(*) AS n FROM user_topics
           GROUP BY topic_id ORDER BY n DESC, topic_id`,
        )
        .all() as { topic_id: TopicId }[]
    ).map((r) => r.topic_id);
  }

  /**
   * Refresh stale followed topics one at a time (so the quota check before each
   * search sees the cost of the previous one). Returns the topics refreshed.
   */
  async runOnce(): Promise<TopicId[]> {
    if (this.running) return [];
    this.running = true;
    try {
      const refreshed: TopicId[] = [];
      for (const topicId of this.followedTopics()) {
        refreshed.push(...(await this.catalog.ensureFresh([topicId])));
      }
      if (refreshed.length > 0) this.logger.info("background refresh", { refreshed });
      return refreshed;
    } catch (err) {
      this.logger.error("background refresh failed", { err });
      return [];
    } finally {
      this.running = false;
    }
  }

  /** Run shortly after startup, then every `intervalMs`. */
  start(intervalMs: number, initialDelayMs = 5_000): void {
    if (intervalMs <= 0) return;
    const tick = () => void this.runOnce();
    this.timer = setTimeout(
      function loop(this: Refresher) {
        tick();
        this.timer = setInterval(tick, intervalMs);
        this.timer.unref();
      }.bind(this),
      initialDelayMs,
    );
    this.timer.unref();
  }

  stop(): void {
    clearTimeout(this.timer);
    clearInterval(this.timer);
  }
}

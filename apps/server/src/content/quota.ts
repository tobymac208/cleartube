import { dayKey } from "@cleartube/shared";
import type { Db } from "../db";

/** YouTube's daily quota resets at midnight Pacific time. */
export function quotaDay(at: Date): string {
  return dayKey(at, "America/Los_Angeles");
}

/** Tracks YouTube Data API units spent per quota day, so we never blow the budget. */
export class QuotaTracker {
  constructor(
    private readonly db: Db,
    private readonly now: () => Date,
    readonly dailyBudget: number,
  ) {}

  record(units: number): void {
    this.db
      .prepare(
        `INSERT INTO youtube_quota (day, units) VALUES (?, ?)
         ON CONFLICT(day) DO UPDATE SET units = units + excluded.units`,
      )
      .run(quotaDay(this.now()), units);
  }

  usedToday(): number {
    const row = this.db
      .prepare("SELECT units FROM youtube_quota WHERE day = ?")
      .get(quotaDay(this.now())) as { units: number } | undefined;
    return row?.units ?? 0;
  }

  remaining(): number {
    return Math.max(this.dailyBudget - this.usedToday(), 0);
  }
}

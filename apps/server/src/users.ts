import { dayKey, isTopicId, type QuietHours, type TopicId, type User } from "@cleartube/shared";
import { pendingEmailChange } from "./auth/tokens";
import type { Db } from "./db";

interface UserRow {
  id: number;
  email: string;
  password_hash: string;
  email_verified_at: string | null;
  display_name: string;
  timezone: string;
  daily_limit: number;
  pending_daily_limit: number | null;
  pending_effective_day: string | null;
  quiet_start: string | null;
  quiet_end: string | null;
  break_every: number;
  blocked_words: string;
  terms_accepted_at: string | null;
}

export function findUserByEmail(db: Db, email: string): UserRow | undefined {
  return db.prepare("SELECT * FROM users WHERE email = ?").get(email) as UserRow | undefined;
}

export function findUserRow(db: Db, id: number): UserRow | undefined {
  return db.prepare("SELECT * FROM users WHERE id = ?").get(id) as UserRow | undefined;
}

export function getUserTopics(db: Db, userId: number): { topicId: TopicId; weight: number }[] {
  const rows = db
    .prepare("SELECT topic_id, weight FROM user_topics WHERE user_id = ? ORDER BY rowid")
    .all(userId) as { topic_id: string; weight: number }[];
  // Ignore topics that have since been removed from the catalogue.
  return rows
    .filter((r) => isTopicId(r.topic_id))
    .map((r) => ({ topicId: r.topic_id as TopicId, weight: r.weight }));
}

/**
 * The daily limit in force on `today`. Raising the limit only takes effect the
 * next day, so it can't be bumped in the moment to keep scrolling; once that day
 * arrives, the pending value is promoted.
 */
export function effectiveDailyLimit(db: Db, row: UserRow, today: string): number {
  if (row.pending_daily_limit !== null && row.pending_effective_day !== null) {
    if (today >= row.pending_effective_day) {
      db.prepare(
        "UPDATE users SET daily_limit = ?, pending_daily_limit = NULL, pending_effective_day = NULL WHERE id = ?",
      ).run(row.pending_daily_limit, row.id);
      row.daily_limit = row.pending_daily_limit;
      row.pending_daily_limit = null;
      row.pending_effective_day = null;
    }
  }
  return row.daily_limit;
}

let adminEmails: ReadonlySet<string> = new Set();

/** Set which emails are admins (from ADMIN_EMAILS). Called once at startup. */
export function configureAdmins(emails: readonly string[]): void {
  adminEmails = new Set(emails.map((e) => e.toLowerCase()));
}

/** Admin rights need a listed email that the account has verified. */
export function isAdmin(row: UserRow): boolean {
  return row.email_verified_at !== null && adminEmails.has(row.email.toLowerCase());
}

export function quietHoursOf(row: UserRow): QuietHours | null {
  return row.quiet_start && row.quiet_end ? { start: row.quiet_start, end: row.quiet_end } : null;
}

export function blockedWordsOf(row: UserRow): string[] {
  return JSON.parse(row.blocked_words) as string[];
}

export function toUser(db: Db, row: UserRow, now: Date): User {
  const limit = effectiveDailyLimit(db, row, dayKey(now, row.timezone));
  return {
    id: row.id,
    email: row.email,
    emailVerified: row.email_verified_at !== null,
    isAdmin: isAdmin(row),
    pendingEmail: pendingEmailChange(db, row.id, now.getTime()),
    displayName: row.display_name,
    timezone: row.timezone,
    dailyLimit: limit,
    pendingDailyLimit: row.pending_daily_limit,
    quietHours: quietHoursOf(row),
    breakEvery: row.break_every,
    blockedWords: blockedWordsOf(row),
    topics: getUserTopics(db, row.id).map((t) => t.topicId),
    termsAccepted: row.terms_accepted_at !== null,
  };
}

export type { UserRow };

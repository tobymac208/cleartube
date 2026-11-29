import type { Db } from "../db";

/**
 * Per-account brute-force protection, keyed by the normalised email so that it
 * behaves identically whether or not an account exists (no enumeration). This
 * complements the per-IP limits, which a botnet spread over many IPs can evade.
 */

/** Wrong passwords allowed before the first lock. */
export const FREE_ATTEMPTS = 5;
/** Lock lengths for the 1st, 2nd, ... lock (minutes); the last one repeats. */
export const LOCK_STEPS_MINUTES = [1, 5, 15, 60, 240, 1440];
/** Failures older than this are forgotten. */
const DECAY_MS = 24 * 60 * 60 * 1000;
/** Don't email the owner about attempts more than once in this period. */
const NOTIFY_EVERY_MS = 24 * 60 * 60 * 1000;

interface Row {
  failures: number;
  locked_until: number;
  last_failed_at: number;
  notified_at: number | null;
}

/** When the email's lock ends, or null if it isn't locked. */
export function lockedUntil(db: Db, email: string, now: number): number | null {
  const row = db.prepare("SELECT locked_until FROM login_failures WHERE email = ?").get(email) as
    { locked_until: number } | undefined;
  return row && row.locked_until > now ? row.locked_until : null;
}

/**
 * Record a wrong password. Returns the new lock (if any) and whether the owner
 * should be told (once per day, when a lock first starts).
 */
export function recordFailure(
  db: Db,
  email: string,
  now: number,
): { lockedUntil: number | null; notify: boolean } {
  const row = db.prepare("SELECT * FROM login_failures WHERE email = ?").get(email) as
    Row | undefined;
  const failures = (row && now - row.last_failed_at < DECAY_MS ? row.failures : 0) + 1;
  let until = 0;
  if (failures >= FREE_ATTEMPTS) {
    const step = Math.min(failures - FREE_ATTEMPTS, LOCK_STEPS_MINUTES.length - 1);
    until = now + LOCK_STEPS_MINUTES[step]! * 60 * 1000;
  }
  const notify =
    failures === FREE_ATTEMPTS && (!row?.notified_at || now - row.notified_at > NOTIFY_EVERY_MS);
  db.prepare(
    `INSERT INTO login_failures (email, failures, locked_until, last_failed_at, notified_at)
     VALUES (?1, ?2, ?3, ?4, ?5)
     ON CONFLICT(email) DO UPDATE SET failures = ?2, locked_until = ?3, last_failed_at = ?4,
       notified_at = COALESCE(?5, notified_at)`,
  ).run(email, failures, until, now, notify ? now : null);
  return { lockedUntil: until > now ? until : null, notify };
}

/**
 * A successful sign-in or password reset resets the count and lifts the lock.
 * When the owner was last notified is kept, so the once-a-day notice limit holds
 * even if attempts resume after the owner signs in.
 */
export function clearFailures(db: Db, email: string): void {
  db.prepare("UPDATE login_failures SET failures = 0, locked_until = 0 WHERE email = ?").run(email);
}

export function lockMessage(until: number, now: number): string {
  const minutes = Math.max(1, Math.ceil((until - now) / 60_000));
  const wait =
    minutes >= 60
      ? `${Math.round(minutes / 60)} hour${minutes >= 90 ? "s" : ""}`
      : `${minutes} minute${minutes === 1 ? "" : "s"}`;
  return `Too many wrong passwords. Try again in ${wait}, reset your password, or sign in with a passkey.`;
}

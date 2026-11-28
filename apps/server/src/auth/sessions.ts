import { createHash, randomBytes } from "node:crypto";
import type { Db } from "../db";

export const SESSION_COOKIE = "ct_session";
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** Sessions are extended on use once less than this much time remains. */
const RENEW_WHEN_REMAINING_MS = 15 * 24 * 60 * 60 * 1000;

/** Only the SHA-256 of a token is stored, so a leaked database can't be used to log in. */
function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function createSession(
  db: Db,
  userId: number,
  now: number,
): { token: string; expiresAt: number } {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = now + SESSION_TTL_MS;
  db.prepare(
    "INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
  ).run(hashToken(token), userId, now, expiresAt);
  return { token, expiresAt };
}

/** Returns the session's user id, or null if the token is unknown or expired. Slides the expiry. */
export function validateSession(
  db: Db,
  token: string,
  now: number,
): { userId: number; expiresAt: number; renewed: boolean } | null {
  const tokenHash = hashToken(token);
  const row = db
    .prepare("SELECT user_id, expires_at FROM sessions WHERE token_hash = ?")
    .get(tokenHash) as { user_id: number; expires_at: number } | undefined;
  if (!row) return null;
  if (row.expires_at <= now) {
    db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash);
    return null;
  }
  if (row.expires_at - now < RENEW_WHEN_REMAINING_MS) {
    const expiresAt = now + SESSION_TTL_MS;
    db.prepare("UPDATE sessions SET expires_at = ? WHERE token_hash = ?").run(expiresAt, tokenHash);
    return { userId: row.user_id, expiresAt, renewed: true };
  }
  return { userId: row.user_id, expiresAt: row.expires_at, renewed: false };
}

export function deleteSession(db: Db, token: string): void {
  db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(hashToken(token));
}

export function deleteExpiredSessions(db: Db, now: number): void {
  db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(now);
}

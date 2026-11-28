import type { Context } from "hono";
import { setCookie } from "hono/cookie";
import type { Db } from "../db";
import { hashToken, newToken } from "./tokens";

export const SESSION_COOKIE = "ct_session";
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** Sessions are extended on use once less than this much time remains. */
const RENEW_WHEN_REMAINING_MS = 15 * 24 * 60 * 60 * 1000;

export function createSession(
  db: Db,
  userId: number,
  now: number,
): { token: string; expiresAt: number } {
  const token = newToken();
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

/** Revoke every session for a user, optionally keeping the one making the request. */
export function deleteUserSessions(db: Db, userId: number, keepToken?: string): void {
  if (keepToken) {
    db.prepare("DELETE FROM sessions WHERE user_id = ? AND token_hash != ?").run(
      userId,
      hashToken(keepToken),
    );
  } else {
    db.prepare("DELETE FROM sessions WHERE user_id = ?").run(userId);
  }
}

/** True if the session still exists and hasn't expired (no sliding renewal). */
export function sessionIsLive(db: Db, token: string, now: number): boolean {
  return (
    db
      .prepare("SELECT 1 FROM sessions WHERE token_hash = ? AND expires_at > ?")
      .get(hashToken(token), now) !== undefined
  );
}

/** Create a session and set its cookie on the response. */
export function startSession(
  c: Context,
  db: Db,
  userId: number,
  now: number,
  secure: boolean,
): void {
  const { token, expiresAt } = createSession(db, userId, now);
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    secure,
    sameSite: "Lax",
    path: "/",
    expires: new Date(expiresAt),
  });
}

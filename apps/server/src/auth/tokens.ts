import { createHash, randomBytes } from "node:crypto";
import type { Db } from "../db";

/** A random 256-bit token, URL-safe. */
export function newToken(): string {
  return randomBytes(32).toString("base64url");
}

/**
 * Only the SHA-256 of a token is ever stored, so a leaked database can't be used
 * to sign in or to use an emailed link.
 */
export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export type EmailTokenPurpose = "verify_email" | "reset_password" | "change_email";

export const EMAIL_TOKEN_TTL_MS: Record<EmailTokenPurpose, number> = {
  verify_email: 24 * 60 * 60 * 1000,
  reset_password: 60 * 60 * 1000,
  change_email: 24 * 60 * 60 * 1000,
};

/** A new link for the same purpose can't be requested more often than this. */
export const EMAIL_TOKEN_COOLDOWN_MS = 60 * 1000;

/**
 * Issue a single-use emailed token. Any earlier unused token for the same user
 * and purpose is invalidated, so only the newest link works.
 */
export function issueEmailToken(
  db: Db,
  userId: number,
  purpose: EmailTokenPurpose,
  now: number,
  newEmail: string | null = null,
): string {
  const token = newToken();
  db.prepare("DELETE FROM email_tokens WHERE user_id = ? AND purpose = ? AND used_at IS NULL").run(
    userId,
    purpose,
  );
  db.prepare(
    `INSERT INTO email_tokens (token_hash, user_id, purpose, new_email, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(hashToken(token), userId, purpose, newEmail, now, now + EMAIL_TOKEN_TTL_MS[purpose]);
  return token;
}

/** When the newest token for this user and purpose was issued, if any. */
export function lastIssuedAt(db: Db, userId: number, purpose: EmailTokenPurpose): number | null {
  const row = db
    .prepare("SELECT MAX(created_at) AS t FROM email_tokens WHERE user_id = ? AND purpose = ?")
    .get(userId, purpose) as { t: number | null };
  return row.t;
}

/**
 * Atomically mark a token used and return it. Returns null if it doesn't exist,
 * is for another purpose, has expired, or was already used. Call inside a
 * transaction together with the change the token authorises.
 */
export function consumeEmailToken(
  db: Db,
  token: string,
  purposes: readonly EmailTokenPurpose[],
  now: number,
): { userId: number; purpose: EmailTokenPurpose; newEmail: string | null } | null {
  const placeholders = purposes.map(() => "?").join(",");
  const row = db
    .prepare(
      `UPDATE email_tokens SET used_at = ?
       WHERE token_hash = ? AND purpose IN (${placeholders}) AND used_at IS NULL AND expires_at > ?
       RETURNING user_id, purpose, new_email`,
    )
    .get(now, hashToken(token), ...purposes, now) as
    { user_id: number; purpose: EmailTokenPurpose; new_email: string | null } | undefined;
  return row ? { userId: row.user_id, purpose: row.purpose, newEmail: row.new_email } : null;
}

/** The address of a pending (unused, unexpired) email change, if any. */
export function pendingEmailChange(db: Db, userId: number, now: number): string | null {
  const row = db
    .prepare(
      `SELECT new_email FROM email_tokens
       WHERE user_id = ? AND purpose = 'change_email' AND used_at IS NULL AND expires_at > ?
       ORDER BY created_at DESC LIMIT 1`,
    )
    .get(userId, now) as { new_email: string } | undefined;
  return row?.new_email ?? null;
}

/**
 * Void a user's unused links of the given purposes. Every credential change
 * calls this so that a link issued under the old credentials (or to the old
 * address) can't be used afterwards.
 *
 * Links are expired rather than deleted, so their issue time still counts
 * towards the resend cooldown: cancelling must not allow an immediate resend.
 */
export function revokeEmailTokens(
  db: Db,
  userId: number,
  purposes: readonly EmailTokenPurpose[],
  now: number,
): void {
  const placeholders = purposes.map(() => "?").join(",");
  db.prepare(
    `UPDATE email_tokens SET expires_at = MIN(expires_at, ?)
     WHERE user_id = ? AND used_at IS NULL AND purpose IN (${placeholders})`,
  ).run(now, userId, ...purposes);
}

/** The user a valid, unused token belongs to, without consuming it. */
export function peekEmailToken(
  db: Db,
  token: string,
  purpose: EmailTokenPurpose,
  now: number,
): number | null {
  const row = db
    .prepare(
      `SELECT user_id FROM email_tokens
       WHERE token_hash = ? AND purpose = ? AND used_at IS NULL AND expires_at > ?`,
    )
    .get(hashToken(token), purpose, now) as { user_id: number } | undefined;
  return row?.user_id ?? null;
}

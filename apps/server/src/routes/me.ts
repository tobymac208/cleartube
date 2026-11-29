import { Hono } from "hono";
import { deleteCookie } from "hono/cookie";
import {
  changeEmailSchema,
  addDays,
  changePasswordSchema,
  dayKey,
  deleteAccountSchema,
  interestsSchema,
  settingsSchema,
} from "@cleartube/shared";
import { hashPassword, verifyPassword } from "../auth/password";
import { checkPassword } from "../auth/passwordPolicy";
import { deleteUserSessions, SESSION_COOKIE, sessionIsLive } from "../auth/sessions";
import {
  EMAIL_TOKEN_COOLDOWN_MS,
  issueEmailToken,
  lastIssuedAt,
  revokeEmailTokens,
} from "../auth/tokens";
import type { AppContext } from "../app";
import { transaction } from "../db";
import { jsonError, parseBody, requireAuth, type AppEnv } from "../http";
import {
  confirmEmailChangeMessage,
  emailChangeRequestedNotice,
  passwordChangedNotice,
} from "../mail/templates";
import { effectiveDailyLimit, findUserByEmail, findUserRow, getUserTopics, toUser } from "../users";

export function meRoutes(ctx: AppContext) {
  const { db, now } = ctx;
  const app = new Hono<AppEnv>();
  app.use("*", requireAuth(db, now));

  /**
   * After awaiting a (slow) password check, confirm nothing changed meanwhile: the
   * password is still the one verified and this session wasn't revoked, e.g. by a
   * password reset. Call synchronously, together with the action it guards.
   */
  function stillAuthorized(userId: number, verifiedHash: string, sessionToken: string): boolean {
    const current = findUserRow(db, userId);
    return (
      current?.password_hash === verifiedHash && sessionIsLive(db, sessionToken, now().getTime())
    );
  }
  const STALE = "Your account's sign-in details just changed. Please sign in again.";

  /** Agree to the Terms and Privacy Policy (accounts created before they existed). */
  app.post("/accept-terms", (c) => {
    const userId = c.get("userId");
    db.prepare(
      "UPDATE users SET terms_accepted_at = COALESCE(terms_accepted_at, ?) WHERE id = ?",
    ).run(now().toISOString(), userId);
    return c.json({ user: toUser(db, findUserRow(db, userId)!, now()) });
  });

  app.get("/interests", (c) => c.json({ topics: getUserTopics(db, c.get("userId")) }));

  /** Replace the set of followed topics. Weights of topics that stay are kept. */
  app.put("/interests", async (c) => {
    const body = await parseBody(c, interestsSchema);
    if (!body.ok) return body.response;
    const userId = c.get("userId");
    const topics = body.data.topics;
    transaction(db, () => {
      const placeholders = topics.map(() => "?").join(",");
      db.prepare(
        `DELETE FROM user_topics WHERE user_id = ? AND topic_id NOT IN (${placeholders})`,
      ).run(userId, ...topics);
      const insert = db.prepare(
        "INSERT OR IGNORE INTO user_topics (user_id, topic_id, weight) VALUES (?, ?, 1.0)",
      );
      for (const t of topics) insert.run(userId, t);
    });
    return c.json({ user: toUser(db, findUserRow(db, userId)!, now()) });
  });

  /**
   * Update settings. Lowering the daily limit applies immediately; raising it only
   * applies from tomorrow, so it can't be used to keep scrolling right now.
   */
  app.patch("/settings", async (c) => {
    const body = await parseBody(c, settingsSchema);
    if (!body.ok) return body.response;
    const userId = c.get("userId");
    const { displayName, timezone, dailyLimit, quietHours, breakEvery, blockedWords } = body.data;

    transaction(db, () => {
      if (displayName !== undefined) {
        db.prepare("UPDATE users SET display_name = ? WHERE id = ?").run(displayName, userId);
      }
      if (timezone !== undefined) {
        db.prepare("UPDATE users SET timezone = ? WHERE id = ?").run(timezone, userId);
      }
      if (quietHours !== undefined) {
        db.prepare("UPDATE users SET quiet_start = ?, quiet_end = ? WHERE id = ?").run(
          quietHours?.start ?? null,
          quietHours?.end ?? null,
          userId,
        );
      }
      if (breakEvery !== undefined) {
        db.prepare("UPDATE users SET break_every = ? WHERE id = ?").run(breakEvery, userId);
      }
      if (blockedWords !== undefined) {
        db.prepare("UPDATE users SET blocked_words = ? WHERE id = ?").run(
          JSON.stringify(blockedWords),
          userId,
        );
      }
      if (dailyLimit !== undefined) {
        const row = findUserRow(db, userId)!;
        const today = dayKey(now(), row.timezone);
        const current = effectiveDailyLimit(db, row, today);
        if (dailyLimit <= current) {
          db.prepare(
            "UPDATE users SET daily_limit = ?, pending_daily_limit = NULL, pending_effective_day = NULL WHERE id = ?",
          ).run(dailyLimit, userId);
        } else {
          db.prepare(
            "UPDATE users SET pending_daily_limit = ?, pending_effective_day = ? WHERE id = ?",
          ).run(dailyLimit, addDays(today, 1), userId);
        }
      }
    });
    return c.json({ user: toUser(db, findUserRow(db, userId)!, now()) });
  });

  /**
   * Change password. Every other device is signed out; this one stays signed in.
   * Outstanding reset links and pending email changes are voided, since they were
   * authorised under the old password.
   */
  app.post("/password", async (c) => {
    const body = await parseBody(c, changePasswordSchema);
    if (!body.ok) return body.response;
    const row = findUserRow(db, c.get("userId"))!;
    if (!(await verifyPassword(body.data.currentPassword, row.password_hash))) {
      return jsonError(c, 403, "Your current password is incorrect");
    }
    if (body.data.newPassword === body.data.currentPassword) {
      return jsonError(c, 400, "Your new password must be different from your current one");
    }
    const problem = await checkPassword(
      body.data.newPassword,
      { email: row.email, displayName: row.display_name },
      { pwned: ctx.pwned, logger: ctx.logger },
    );
    if (problem) return jsonError(c, 400, problem, [{ path: "newPassword", message: problem }]);
    const hash = await hashPassword(body.data.newPassword, ctx.passwordParams);
    const changed = transaction(db, () => {
      // This session may have been signed out while we were hashing.
      if (!sessionIsLive(db, c.get("sessionToken"), now().getTime())) return "signed-out";
      // Only apply if the password is still the one we just verified: a concurrent
      // change that committed while we were hashing must not be overwritten.
      const { changes } = db
        .prepare("UPDATE users SET password_hash = ? WHERE id = ? AND password_hash = ?")
        .run(hash, row.id, row.password_hash);
      if (changes === 0) return false;
      revokeEmailTokens(db, row.id, ["reset_password", "change_email"], now().getTime());
      deleteUserSessions(db, row.id, c.get("sessionToken"));
      return true;
    });
    if (changed === "signed-out") return jsonError(c, 401, STALE);
    if (!changed) {
      return jsonError(c, 409, "Your password was just changed elsewhere. Please try again.");
    }
    ctx.sendMail(passwordChangedNotice(row.email));
    return c.body(null, 204);
  });

  /**
   * Start an email change. Nothing changes until the new address confirms via its
   * emailed link; the current address is told, in case this isn't the owner.
   */
  app.post("/email", async (c) => {
    const body = await parseBody(c, changeEmailSchema);
    if (!body.ok) return body.response;
    const row = findUserRow(db, c.get("userId"))!;
    if (!(await verifyPassword(body.data.password, row.password_hash))) {
      return jsonError(c, 403, "Incorrect password");
    }
    const newEmail = body.data.newEmail;
    // Everything from here to issuing the token runs synchronously, so no other
    // request can interleave between these checks and the issue.
    if (!stillAuthorized(row.id, row.password_hash, c.get("sessionToken"))) {
      return jsonError(c, 401, STALE);
    }
    if (newEmail === row.email) return jsonError(c, 400, "That's already your email");
    if (findUserByEmail(db, newEmail)) {
      return jsonError(c, 409, "An account with that email already exists");
    }
    // Checked before issuing, so an early repeat doesn't void the link just sent.
    const last = lastIssuedAt(db, row.id, "change_email");
    if (last !== null && now().getTime() - last < EMAIL_TOKEN_COOLDOWN_MS) {
      return jsonError(c, 429, "We just sent a link. Please wait a minute before trying again.");
    }
    const token = issueEmailToken(db, row.id, "change_email", now().getTime(), newEmail);
    ctx.sendMail(confirmEmailChangeMessage(newEmail, ctx.appUrl("/verify-email", { token })));
    ctx.sendMail(emailChangeRequestedNotice(row.email, newEmail));
    return c.json({ user: toUser(db, row, now()) }, 202);
  });

  /** Cancel a pending email change. */
  app.delete("/email/pending", (c) => {
    revokeEmailTokens(db, c.get("userId"), ["change_email"], now().getTime());
    return c.json({ user: toUser(db, findUserRow(db, c.get("userId"))!, now()) });
  });

  /** Permanently delete the account and all its data. Requires the password. */
  app.delete("/", async (c) => {
    const body = await parseBody(c, deleteAccountSchema);
    if (!body.ok) return body.response;
    const row = findUserRow(db, c.get("userId"));
    if (!row || !(await verifyPassword(body.data.password, row.password_hash))) {
      return jsonError(c, 403, "Incorrect password");
    }
    if (!stillAuthorized(row.id, row.password_hash, c.get("sessionToken"))) {
      return jsonError(c, 401, STALE);
    }
    db.prepare("DELETE FROM users WHERE id = ?").run(row.id); // cascades to all user data
    deleteCookie(c, SESSION_COOKIE, { path: "/" });
    return c.body(null, 204);
  });

  return app;
}

import { Hono } from "hono";
import { deleteCookie } from "hono/cookie";
import {
  changeEmailSchema,
  changePasswordSchema,
  dayKey,
  deleteAccountSchema,
  interestsSchema,
  settingsSchema,
} from "@cleartube/shared";
import { hashPassword, verifyPassword } from "../auth/password";
import { deleteUserSessions, SESSION_COOKIE } from "../auth/sessions";
import { issueEmailToken } from "../auth/tokens";
import type { AppContext } from "../app";
import { transaction } from "../db";
import { jsonError, parseBody, requireAuth, type AppEnv } from "../http";
import {
  confirmEmailChangeMessage,
  emailChangeRequestedNotice,
  passwordChangedNotice,
} from "../mail/templates";
import { effectiveDailyLimit, findUserByEmail, findUserRow, getUserTopics, toUser } from "../users";

function nextDay(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

export function meRoutes(ctx: AppContext) {
  const { db, now } = ctx;
  const app = new Hono<AppEnv>();
  app.use("*", requireAuth(db, now));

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
    const { displayName, timezone, dailyLimit } = body.data;

    transaction(db, () => {
      if (displayName !== undefined) {
        db.prepare("UPDATE users SET display_name = ? WHERE id = ?").run(displayName, userId);
      }
      if (timezone !== undefined) {
        db.prepare("UPDATE users SET timezone = ? WHERE id = ?").run(timezone, userId);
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
          ).run(dailyLimit, nextDay(today), userId);
        }
      }
    });
    return c.json({ user: toUser(db, findUserRow(db, userId)!, now()) });
  });

  /** Change password. Every other device is signed out; this one stays signed in. */
  app.post("/password", async (c) => {
    const body = await parseBody(c, changePasswordSchema);
    if (!body.ok) return body.response;
    const row = findUserRow(db, c.get("userId"))!;
    if (!(await verifyPassword(body.data.currentPassword, row.password_hash))) {
      return jsonError(c, 403, "Your current password is incorrect");
    }
    const hash = await hashPassword(body.data.newPassword, ctx.passwordParams);
    transaction(db, () => {
      db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(hash, row.id);
      // Any outstanding reset link was requested for the old password; void it.
      db.prepare(
        "DELETE FROM email_tokens WHERE user_id = ? AND purpose = 'reset_password' AND used_at IS NULL",
      ).run(row.id);
      deleteUserSessions(db, row.id, c.get("sessionToken"));
    });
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
    if (newEmail === row.email) return jsonError(c, 400, "That's already your email");
    if (findUserByEmail(db, newEmail)) {
      return jsonError(c, 409, "An account with that email already exists");
    }
    const token = issueEmailToken(db, row.id, "change_email", now().getTime(), newEmail);
    ctx.sendMail(confirmEmailChangeMessage(newEmail, ctx.appUrl("/verify-email", { token })));
    ctx.sendMail(emailChangeRequestedNotice(row.email, newEmail));
    return c.json({ user: toUser(db, row, now()) }, 202);
  });

  /** Cancel a pending email change. */
  app.delete("/email/pending", (c) => {
    db.prepare(
      "DELETE FROM email_tokens WHERE user_id = ? AND purpose = 'change_email' AND used_at IS NULL",
    ).run(c.get("userId"));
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
    db.prepare("DELETE FROM users WHERE id = ?").run(row.id); // cascades to all user data
    deleteCookie(c, SESSION_COOKIE, { path: "/" });
    return c.body(null, 204);
  });

  return app;
}

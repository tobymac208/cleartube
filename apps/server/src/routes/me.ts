import { Hono } from "hono";
import { deleteCookie } from "hono/cookie";
import { dayKey, deleteAccountSchema, interestsSchema, settingsSchema } from "@cleartube/shared";
import { verifyPassword } from "../auth/password";
import { SESSION_COOKIE } from "../auth/sessions";
import type { AppContext } from "../app";
import { transaction } from "../db";
import { jsonError, parseBody, requireAuth, type AppEnv } from "../http";
import { effectiveDailyLimit, findUserRow, getUserTopics, toUser } from "../users";

function nextDay(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

export function meRoutes({ db, now }: AppContext) {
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

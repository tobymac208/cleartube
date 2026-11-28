import { Hono, type MiddlewareHandler } from "hono";
import { adminTermSchema, moderationSchema, type ReportReason } from "@cleartube/shared";
import type { AppContext } from "../app";
import { jsonError, parseBody, requireAuth, type AppEnv } from "../http";
import { findUserRow, isAdmin } from "../users";

function requireAdmin(ctx: AppContext): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const row = findUserRow(ctx.db, c.get("userId"));
    if (!row || !isAdmin(row)) return jsonError(c, 403, "Admins only");
    await next();
  };
}

/** Moderation and operations, for accounts listed in ADMIN_EMAILS. */
export function adminRoutes(ctx: AppContext) {
  const { db, now, logger } = ctx;
  const app = new Hono<AppEnv>();
  app.use("*", requireAuth(db, now), requireAdmin(ctx));

  app.get("/stats", (c) => {
    const count = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
    return c.json({
      quota: {
        used: ctx.quota.usedToday(),
        budget: ctx.quota.dailyBudget,
        source: ctx.provider.name,
      },
      users: count("SELECT COUNT(*) AS n FROM users"),
      videos: count("SELECT COUNT(*) AS n FROM videos"),
      openReports: count(
        `SELECT COUNT(DISTINCT r.video_id) AS n FROM reports r
         WHERE NOT EXISTS (SELECT 1 FROM video_moderation m WHERE m.video_id = r.video_id)`,
      ),
    });
  });

  /** Reported reels awaiting a decision, most-reported first. */
  app.get("/reports", (c) => {
    const rows = db
      .prepare(
        `SELECT r.video_id AS videoId, COUNT(*) AS count, MAX(r.created_at) AS lastReportedAt,
                v.title, v.channel_title AS channelTitle, v.topic_id AS topicId
         FROM reports r
         LEFT JOIN videos v ON v.id = r.video_id
         WHERE NOT EXISTS (SELECT 1 FROM video_moderation m WHERE m.video_id = r.video_id)
         GROUP BY r.video_id
         ORDER BY count DESC, lastReportedAt DESC
         LIMIT 100`,
      )
      .all() as {
      videoId: string;
      count: number;
      lastReportedAt: number;
      title: string | null;
      channelTitle: string | null;
      topicId: string | null;
    }[];
    const reasonsStmt = db.prepare(
      "SELECT reason, COUNT(*) AS n FROM reports WHERE video_id = ? GROUP BY reason ORDER BY n DESC",
    );
    const notesStmt = db.prepare(
      `SELECT note FROM reports WHERE video_id = ? AND note IS NOT NULL
       ORDER BY created_at DESC LIMIT 5`,
    );
    return c.json({
      reports: rows.map((r) => ({
        ...r,
        reasons: reasonsStmt.all(r.videoId) as { reason: ReportReason; n: number }[],
        notes: (notesStmt.all(r.videoId) as { note: string }[]).map((n) => n.note),
      })),
    });
  });

  /** Remove a reel for everyone, or allow it (overriding the report threshold). */
  app.post("/reports/:videoId", async (c) => {
    const body = await parseBody(c, moderationSchema);
    if (!body.ok) return body.response;
    const videoId = c.req.param("videoId");
    db.prepare(
      `INSERT INTO video_moderation (video_id, status, decided_by, decided_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(video_id) DO UPDATE SET status = excluded.status,
         decided_by = excluded.decided_by, decided_at = excluded.decided_at`,
    ).run(videoId, body.data.decision, c.get("userId"), now().getTime());
    logger.info("moderation decision", {
      videoId,
      decision: body.data.decision,
      adminId: c.get("userId"),
    });
    return c.body(null, 204);
  });

  app.get("/terms", (c) =>
    c.json({
      terms: db
        .prepare("SELECT term, created_at AS createdAt FROM filter_terms ORDER BY term")
        .all(),
    }),
  );

  /** Add a word or phrase to the filter for everyone. Applies to cached reels at once. */
  app.post("/terms", async (c) => {
    const body = await parseBody(c, adminTermSchema);
    if (!body.ok) return body.response;
    db.prepare(
      "INSERT OR IGNORE INTO filter_terms (term, added_by, created_at) VALUES (?, ?, ?)",
    ).run(body.data.term, c.get("userId"), now().getTime());
    logger.info("filter term added", { term: body.data.term, adminId: c.get("userId") });
    return c.body(null, 204);
  });

  app.delete("/terms/:term", (c) => {
    const term = decodeURIComponent(c.req.param("term"));
    db.prepare("DELETE FROM filter_terms WHERE term = ?").run(term);
    logger.info("filter term removed", { term, adminId: c.get("userId") });
    return c.body(null, 204);
  });

  return app;
}

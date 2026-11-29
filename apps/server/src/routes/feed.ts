import { Hono } from "hono";
import { feedbackSchema, reportSchema, viewSchema } from "@cleartube/shared";
import type { AppContext } from "../app";
import {
  HiddenVideoError,
  LimitReachedError,
  NotFoundError,
  QuietHoursError,
} from "../feed/service";
import { jsonError, parseBody, requireAuth, requireTerms, type AppEnv } from "../http";

export function feedRoutes({ db, now, feed }: AppContext) {
  const app = new Hono<AppEnv>();
  app.use("*", requireAuth(db, now), requireTerms(db));

  app.get("/", async (c) => c.json(await feed.feed(c.get("userId"))));

  app.get("/today", (c) => c.json(feed.today(c.get("userId"))));

  app.post("/views", async (c) => {
    const body = await parseBody(c, viewSchema);
    if (!body.ok) return body.response;
    try {
      return c.json(feed.recordView(c.get("userId"), body.data.videoId));
    } catch (err) {
      if (err instanceof LimitReachedError) {
        return c.json({ error: "You've reached today's limit", ...err.status }, 429);
      }
      if (err instanceof HiddenVideoError) return c.json({ error: err.message, hidden: true }, 410);
      if (err instanceof QuietHoursError) return c.json({ error: err.message, quiet: true }, 403);
      if (err instanceof NotFoundError) return jsonError(c, 404, err.message);
      throw err;
    }
  });

  app.post("/feedback", async (c) => {
    const body = await parseBody(c, feedbackSchema);
    if (!body.ok) return body.response;
    try {
      feed.feedback(c.get("userId"), body.data.videoId, body.data.value);
      return c.body(null, 204);
    } catch (err) {
      if (err instanceof NotFoundError) return jsonError(c, 404, err.message);
      throw err;
    }
  });

  app.post("/reports", async (c) => {
    const body = await parseBody(c, reportSchema);
    if (!body.ok) return body.response;
    try {
      feed.report(c.get("userId"), body.data.videoId, body.data.reason, body.data.note);
      return c.body(null, 204);
    } catch (err) {
      if (err instanceof NotFoundError) return jsonError(c, 404, err.message);
      throw err;
    }
  });

  app.get("/week", (c) => c.json(feed.week(c.get("userId"))));

  return app;
}

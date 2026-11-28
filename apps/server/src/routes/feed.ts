import { Hono } from "hono";
import { feedbackSchema, viewSchema } from "@cleartube/shared";
import type { AppContext } from "../app";
import { LimitReachedError, NotFoundError } from "../feed/service";
import { jsonError, parseBody, requireAuth, type AppEnv } from "../http";

export function feedRoutes({ db, now, feed }: AppContext) {
  const app = new Hono<AppEnv>();
  app.use("*", requireAuth(db, now));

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

  return app;
}

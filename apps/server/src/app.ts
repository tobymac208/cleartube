import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { csrf } from "hono/csrf";
import { HTTPException } from "hono/http-exception";
import { secureHeaders } from "hono/secure-headers";
import { serveStatic } from "@hono/node-server/serve-static";
import { TOPICS } from "@cleartube/shared";
import type { Config } from "./config";
import { Catalog } from "./content/catalog";
import type { VideoProvider } from "./content/types";
import type { Db } from "./db";
import type { Mailer, MailMessage } from "./mail/mailer";
import { FeedService } from "./feed/service";
import { jsonError, type AppEnv } from "./http";
import { accountRoutes } from "./routes/account";
import { authRoutes } from "./routes/auth";
import { feedRoutes } from "./routes/feed";
import { meRoutes } from "./routes/me";

export interface AppDeps {
  db: Db;
  config: Config;
  provider: VideoProvider;
  mailer: Mailer;
  now?: () => Date;
  rng?: () => number;
  /** Override scrypt cost (tests use cheap parameters). */
  passwordParams?: { N: number; r: number; p: number };
  authRateLimit?: { max: number; windowMs: number };
  log?: (msg: string, err?: unknown) => void;
}

/** Dependencies after defaults are filled in; what route modules receive. */
export interface AppContext extends AppDeps {
  now: () => Date;
  catalog: Catalog;
  feed: FeedService;
  /**
   * Send an email without waiting for it. Responses never depend on delivery, so
   * timing can't reveal whether an address has an account.
   */
  sendMail(message: MailMessage): void;
  /** An absolute link into the web app. */
  appUrl(path: string, params?: Record<string, string>): string;
}

export function createApp(deps: AppDeps) {
  const now = deps.now ?? (() => new Date());
  const log = deps.log ?? ((msg: string, err?: unknown) => console.error(msg, err));
  const catalog = new Catalog(deps.db, deps.provider, {
    cacheMs: deps.config.contentCacheHours * 60 * 60 * 1000,
    now: () => now().getTime(),
    log,
  });
  const ctx: AppContext = {
    ...deps,
    now,
    catalog,
    feed: new FeedService(deps.db, catalog, now, deps.rng),
    sendMail: (message) => {
      deps.mailer.send(message).catch((err: unknown) => log(`email to ${message.to} failed`, err));
    },
    appUrl: (path, params = {}) => {
      const url = new URL(path, deps.config.appOrigin);
      for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
      return url.toString();
    },
  };

  const app = new Hono<AppEnv>();

  app.use(
    "*",
    secureHeaders({
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", "data:", "https://i.ytimg.com"],
        frameSrc: ["https://www.youtube-nocookie.com"],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        frameAncestors: ["'none'"],
      },
    }),
  );
  app.use("/api/*", csrf({ origin: deps.config.appOrigin }));
  app.use("/api/*", bodyLimit({ maxSize: 16 * 1024 }));

  app.get("/api/health", (c) =>
    c.json({ ok: true, contentSource: deps.provider.name, time: now().toISOString() }),
  );
  app.get("/api/topics", (c) =>
    c.json({ topics: TOPICS.map(({ id, label, emoji }) => ({ id, label, emoji })) }),
  );
  app.route("/api/auth", authRoutes(ctx));
  app.route("/api/auth", accountRoutes(ctx));
  app.route("/api/me", meRoutes(ctx));
  app.route("/api/feed", feedRoutes(ctx));
  app.all("/api/*", (c) => jsonError(c, 404, "Not found"));

  // In production the API also serves the built web app (single container).
  if (deps.config.webDistPath) {
    const root = deps.config.webDistPath;
    app.use("/*", serveStatic({ root }));
    app.get("/*", serveStatic({ root, path: "index.html" })); // SPA fallback
  }

  app.onError((err, c) => {
    if (err instanceof HTTPException) {
      return c.json({ error: err.message || "Request rejected" }, err.status);
    }
    log("unhandled error", err);
    return c.json({ error: "Something went wrong" }, 500);
  });

  return app;
}

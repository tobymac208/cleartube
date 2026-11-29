import { serve } from "@hono/node-server";
import { buildApp } from "./app";
import { deleteExpiredSessions } from "./auth/sessions";
import { loadConfig } from "./config";
import { DemoProvider } from "./content/demo";
import { QuotaTracker } from "./content/quota";
import { Refresher } from "./content/refresher";
import { YouTubeProvider } from "./content/youtube";
import { openDb } from "./db";
import { EnvelopeReporter, noopReporter, reportingLogger, type ErrorReporter } from "./errors";
import { createLogger, parseLogLevel } from "./logger";
import { deleteExpiredRateLimits } from "./http";
import { HibpChecker } from "./auth/passwordPolicy";
import { TurnstileVerifier } from "./auth/turnstile";
import { createMailer } from "./mail/mailer";

const config = loadConfig();
const baseLogger = createLogger({ level: parseLogLevel(config.logLevel) });

// Error-level log lines also go to the error tracker, when one is configured.
let reporter: ErrorReporter = noopReporter;
if (config.errorTrackingDsn) {
  try {
    reporter = new EnvelopeReporter(config.errorTrackingDsn, {
      release: config.release,
      environment: config.isProduction ? "production" : "development",
      logger: baseLogger,
    });
  } catch (err) {
    baseLogger.error("ERROR_TRACKING_DSN is invalid: errors are only logged", { err });
  }
} else if (config.isProduction) {
  baseLogger.warn("ERROR_TRACKING_DSN is not set: errors are only logged");
}
const logger = reportingLogger(baseLogger, reporter);

process.on("uncaughtException", (err) => {
  logger.error("uncaught exception", { err });
  void reporter.flush().finally(() => process.exit(1));
});
process.on("unhandledRejection", (reason) => {
  logger.error("unhandled promise rejection", { err: reason });
});
const db = openDb(config.databasePath);
const quota = new QuotaTracker(db, () => new Date(), config.youtubeDailyQuota);
const provider = config.youtubeApiKey
  ? new YouTubeProvider(config.youtubeApiKey, fetch, (units) => quota.record(units))
  : new DemoProvider();

if (!config.youtubeApiKey) {
  logger.warn("YOUTUBE_API_KEY is not set: serving built-in demo content");
}

const mailer = createMailer(config);
if (!config.smtpUrl) {
  if (config.isProduction) {
    logger.error(
      "SMTP_URL is not set, so no emails are sent; verification and password reset won't reach users",
    );
  } else {
    logger.warn("SMTP_URL is not set: emails (with their links) are printed to this log");
  }
}
if (config.adminEmails.length === 0) {
  logger.info("ADMIN_EMAILS is not set: no one can use the admin pages");
}

const pwned = config.breachedPasswordCheck ? new HibpChecker() : undefined;
const botCheck =
  config.turnstileSiteKey && config.turnstileSecretKey
    ? new TurnstileVerifier(config.turnstileSecretKey, config.rpId)
    : undefined;
if (!botCheck) {
  (config.isProduction ? logger.warn : logger.info)(
    "TURNSTILE_SITE_KEY/TURNSTILE_SECRET_KEY not set: sign-up has no bot check",
  );
}
const { app, ctx } = buildApp({
  db,
  config,
  provider,
  mailer,
  logger,
  quota,
  pwned,
  botCheck,
  reporter,
});

const refresher = new Refresher(db, ctx.catalog, logger);
refresher.start(config.refreshIntervalMinutes * 60 * 1000);

// Keep stored YouTube data within the API policies' 30-day limit.
const enforceRetention = () =>
  void ctx.catalog
    .enforceRetention()
    .catch((err: unknown) => logger.error("youtube data retention failed", { err }));
setTimeout(enforceRetention, 10_000).unref();

const cleanup = setInterval(
  () => {
    deleteExpiredSessions(db, Date.now());
    deleteExpiredRateLimits(db, Date.now());
    enforceRetention();
  },
  60 * 60 * 1000,
);
cleanup.unref();

const server = serve({ fetch: app.fetch, port: config.port }, (info) => {
  logger.info("listening", { port: info.port, contentSource: provider.name });
});

function shutdown() {
  refresher.stop();
  server.close(() => {
    db.close();
    void reporter.flush().finally(() => process.exit(0));
  });
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

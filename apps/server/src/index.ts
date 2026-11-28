import { serve } from "@hono/node-server";
import { createApp } from "./app";
import { deleteExpiredSessions } from "./auth/sessions";
import { loadConfig } from "./config";
import { DemoProvider } from "./content/demo";
import { YouTubeProvider } from "./content/youtube";
import { openDb } from "./db";
import { ConsoleMailer, SmtpMailer } from "./mail/mailer";

const config = loadConfig();
const db = openDb(config.databasePath);
const provider = config.youtubeApiKey
  ? new YouTubeProvider(config.youtubeApiKey)
  : new DemoProvider();

if (!config.youtubeApiKey) {
  console.warn("YOUTUBE_API_KEY is not set: serving built-in demo content.");
}

const mailer = config.smtpUrl
  ? new SmtpMailer(config.smtpUrl, config.mailFrom)
  : new ConsoleMailer();
if (!config.smtpUrl) {
  const msg = "SMTP_URL is not set: emails (verification, password reset) are printed to this log.";
  if (config.isProduction) console.error(`WARNING: ${msg} Account recovery won't reach users.`);
  else console.warn(msg);
}

const app = createApp({ db, config, provider, mailer });

const cleanup = setInterval(() => deleteExpiredSessions(db, Date.now()), 60 * 60 * 1000);
cleanup.unref();

const server = serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.log(`ClearTube API listening on http://localhost:${info.port}`);
});

function shutdown() {
  server.close(() => {
    db.close();
    process.exit(0);
  });
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

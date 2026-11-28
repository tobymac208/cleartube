import { serve } from "@hono/node-server";
import { createApp } from "./app";
import { deleteExpiredSessions } from "./auth/sessions";
import { loadConfig } from "./config";
import { DemoProvider } from "./content/demo";
import { YouTubeProvider } from "./content/youtube";
import { openDb } from "./db";

const config = loadConfig();
const db = openDb(config.databasePath);
const provider = config.youtubeApiKey
  ? new YouTubeProvider(config.youtubeApiKey)
  : new DemoProvider();

if (!config.youtubeApiKey) {
  console.warn("YOUTUBE_API_KEY is not set: serving built-in demo content.");
}

const app = createApp({ db, config, provider });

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

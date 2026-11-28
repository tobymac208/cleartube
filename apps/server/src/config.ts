export interface Config {
  port: number;
  databasePath: string;
  /** Public origin of the web app; mutating requests from other origins are rejected. */
  appOrigin: string;
  youtubeApiKey: string | undefined;
  contentCacheHours: number;
  isProduction: boolean;
  /** Directory of the built web app to serve, if any (production single-container mode). */
  webDistPath: string | undefined;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const isProduction = env.NODE_ENV === "production";
  return {
    port: Number(env.PORT ?? 8787),
    databasePath: env.DATABASE_PATH ?? "./cleartube.db",
    appOrigin: env.APP_ORIGIN ?? "http://localhost:5173",
    youtubeApiKey: env.YOUTUBE_API_KEY || undefined,
    contentCacheHours: Number(env.CONTENT_CACHE_HOURS ?? 12),
    isProduction,
    webDistPath: env.WEB_DIST_PATH || undefined,
  };
}

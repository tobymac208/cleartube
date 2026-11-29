import { readFileSync } from "node:fs";

export interface Config {
  port: number;
  databasePath: string;
  /** Public origin of the web app; mutating requests from other origins are rejected. */
  appOrigin: string;
  /** WebAuthn relying-party ID: the app's hostname. Passkeys are bound to it. */
  rpId: string;
  youtubeApiKey: string | undefined;
  contentCacheHours: number;
  /** YouTube Data API units available per day (the default project quota is 10,000). */
  youtubeDailyQuota: number;
  /** How often the background job checks for stale topics (minutes); 0 turns it off. */
  refreshIntervalMinutes: number;
  /** Verified accounts with these emails can use the admin pages. */
  adminEmails: string[];
  logLevel: string | undefined;
  /** Check new passwords against Have I Been Pwned (k-anonymity). On unless "false". */
  breachedPasswordCheck: boolean;
  /** SMTP connection URL, e.g. smtps://user:pass@smtp.example.com:465. Unset: emails go to the log. */
  smtpUrl: string | undefined;
  /** From address for outgoing email. */
  mailFrom: string;
  isProduction: boolean;
  /** The commit this build came from, reported by /api/health; "dev" locally. */
  release: string;
  /**
   * How many reverse proxies in front of the app append to X-Forwarded-For (e.g.
   * 1 behind a single load balancer). 0 ignores the header, which is safe but
   * makes every request look like it comes from the proxy.
   */
  trustProxyHops: number;
  /**
   * A header your platform's proxy sets to the visitor's IP (e.g. "x-real-ip" on
   * Railway). Takes precedence over X-Forwarded-For. Only set this if the proxy
   * overwrites any value a visitor sends; otherwise visitors can choose their IP.
   */
  clientIpHeader: string | undefined;
  /** Cloudflare Turnstile keys; bot checks on sign-up are off when unset. */
  turnstileSiteKey: string | undefined;
  turnstileSecretKey: string | undefined;
  /**
   * Where to send errors: a DSN for Sentry or any service that accepts its
   * protocol (GlitchTip, Bugsink, ...). Unset: errors are only logged.
   */
  errorTrackingDsn: string | undefined;
  /** Shown in the privacy policy for questions about privacy practices. */
  contactEmail: string | undefined;
  /** Directory of the built web app to serve, if any (production single-container mode). */
  webDistPath: string | undefined;
}

/** The commit this build came from (written by CD into the image), or "dev". */
function readRelease(path: string): string {
  try {
    return readFileSync(path, "utf8").trim() || "dev";
  } catch {
    return "dev";
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const isProduction = env.NODE_ENV === "production";
  return {
    port: Number(env.PORT ?? 8787),
    databasePath: env.DATABASE_PATH ?? "./cleartube.db",
    appOrigin: env.APP_ORIGIN ?? "http://localhost:5173",
    rpId: new URL(env.APP_ORIGIN ?? "http://localhost:5173").hostname,
    youtubeApiKey: env.YOUTUBE_API_KEY || undefined,
    contentCacheHours: Number(env.CONTENT_CACHE_HOURS ?? 12),
    youtubeDailyQuota: Number(env.YOUTUBE_DAILY_QUOTA ?? 10_000),
    refreshIntervalMinutes: Number(env.REFRESH_INTERVAL_MINUTES ?? 30),
    adminEmails: (env.ADMIN_EMAILS ?? "")
      .split(",")
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),
    logLevel: env.LOG_LEVEL,
    breachedPasswordCheck: env.BREACHED_PASSWORD_CHECK !== "false",
    smtpUrl: env.SMTP_URL || undefined,
    mailFrom: env.MAIL_FROM ?? "ClearTube <no-reply@localhost>",
    isProduction,
    release: readRelease(env.RELEASE_FILE ?? "/app/release"),
    trustProxyHops: Number(env.TRUST_PROXY_HOPS ?? 0),
    clientIpHeader: env.CLIENT_IP_HEADER?.trim().toLowerCase() || undefined,
    turnstileSiteKey: env.TURNSTILE_SITE_KEY || undefined,
    turnstileSecretKey: env.TURNSTILE_SECRET_KEY || undefined,
    errorTrackingDsn: env.ERROR_TRACKING_DSN || undefined,
    contactEmail: env.CONTACT_EMAIL?.trim() || undefined,
    webDistPath: env.WEB_DIST_PATH || undefined,
  };
}

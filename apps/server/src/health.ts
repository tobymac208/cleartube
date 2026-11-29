import type { Db } from "./db";

export type CheckStatus = "ok" | "degraded" | "error";

export interface HealthReport {
  /** False only when the app can't serve anyone (the database is unusable). */
  ok: boolean;
  checks: {
    database: CheckStatus;
    /** Degraded when a followed topic hasn't been refreshed for twice the cache lifetime. */
    content: CheckStatus;
    /** Degraded when today's YouTube quota can't pay for another search. */
    quota: CheckStatus;
  };
  /** Plain-language reasons for anything not "ok", for uptime monitors' keyword checks and humans. */
  warnings: string[];
}

export interface HealthInputs {
  db: Db;
  now: () => Date;
  cacheMs: number;
  /**
   * Reads quota left today and the cost of one search (absent for providers
   * without a quota). Called inside the database check, since it reads the database.
   */
  quota?: () => { remaining: number; costPerSearch: number };
}

/**
 * Checks for /api/health. A failing database makes the app unhealthy (503), so
 * the container is restarted and uptime monitors alert. Stale content and an
 * exhausted quota are reported but stay 200: cached reels are still served,
 * and restarting wouldn't help.
 */
export function checkHealth({ db, now, cacheMs, quota }: HealthInputs): HealthReport {
  const warnings: string[] = [];
  let database: CheckStatus = "ok";
  let content: CheckStatus = "ok";
  let quotaStatus: CheckStatus = "ok";
  try {
    db.prepare("SELECT 1").get();
    const stalest = db
      .prepare(
        `SELECT MIN(COALESCE(f.fetched_at, 0)) AS at FROM (SELECT DISTINCT topic_id FROM user_topics) t
         LEFT JOIN topic_fetches f ON f.topic_id = t.topic_id`,
      )
      .get() as { at: number | null };
    if (stalest.at !== null && now().getTime() - stalest.at > 2 * cacheMs) {
      content = "degraded";
      warnings.push("content refresh is behind: a followed topic hasn't been refreshed recently");
    }
    const q = quota?.();
    if (q && q.remaining < q.costPerSearch) {
      quotaStatus = "degraded";
      warnings.push("YouTube quota exhausted for today: serving cached content");
    }
  } catch {
    database = "error";
    content = "error";
    quotaStatus = "error";
    warnings.length = 0;
    warnings.push("database unavailable");
  }
  return {
    ok: database === "ok",
    checks: { database, content, quota: quotaStatus },
    warnings,
  };
}

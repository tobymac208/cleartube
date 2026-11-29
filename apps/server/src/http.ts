import type { Context, MiddlewareHandler } from "hono";
import { getConnInfo } from "@hono/node-server/conninfo";
import { getCookie } from "hono/cookie";
import type { z } from "zod";
import type { ApiError } from "@cleartube/shared";
import { SESSION_COOKIE, validateSession } from "./auth/sessions";
import type { Db } from "./db";

export type AppEnv = {
  Variables: { userId: number; sessionToken: string; requestId: string };
};

export function jsonError(
  c: Context,
  status: 400 | 401 | 403 | 404 | 409 | 429,
  error: string,
  details?: unknown,
) {
  const body: ApiError = details === undefined ? { error } : { error, details };
  return c.json(body, status);
}

/** Parse and validate a JSON body. Returns the data, or a 400 Response to return as-is. */
export async function parseBody<S extends z.ZodType>(
  c: Context,
  schema: S,
): Promise<{ ok: true; data: z.output<S> } | { ok: false; response: Response }> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return { ok: false, response: jsonError(c, 400, "Expected a JSON body") };
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => ({
      path: i.path.join("."),
      message: i.message,
    }));
    return {
      ok: false,
      response: jsonError(c, 400, details[0]?.message ?? "Invalid request", details),
    };
  }
  return { ok: true, data: parsed.data };
}

export function requireAuth(db: Db, now: () => Date): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const token = getCookie(c, SESSION_COOKIE);
    const session = token ? validateSession(db, token, now().getTime()) : null;
    if (!token || !session) return jsonError(c, 401, "Not signed in");
    c.set("userId", session.userId);
    c.set("sessionToken", token);
    await next();
  };
}

/**
 * After requireAuth: YouTube content is only served to people who have agreed
 * to the Terms (which include YouTube's) and the Privacy Policy.
 */
export function requireTerms(db: Db): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const row = db
      .prepare("SELECT terms_accepted_at FROM users WHERE id = ?")
      .get(c.get("userId")) as { terms_accepted_at: string | null } | undefined;
    if (!row?.terms_accepted_at) {
      return c.json(
        { error: "Please agree to the Terms and Privacy Policy first", termsRequired: true },
        403,
      );
    }
    await next();
  };
}

/**
 * The client's IP address. Behind a reverse proxy (most hosts), the socket
 * address is the proxy's, and the real client is in X-Forwarded-For. That header
 * is client-controlled except for the entries your own proxies append, so only
 * the entry `trustProxyHops` from the right is trusted. With 0 hops (the
 * default), the header is ignored entirely.
 */
export function clientIp(c: Context, trustProxyHops: number, clientIpHeader?: string): string {
  if (clientIpHeader) {
    const ip = c.req.header(clientIpHeader)?.split(",")[0]?.trim();
    if (ip) return ip;
  }
  if (trustProxyHops > 0) {
    const chain = (c.req.header("x-forwarded-for") ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const ip = chain[chain.length - trustProxyHops];
    if (ip) return ip;
  }
  try {
    return getConnInfo(c).remote.address ?? "unknown";
  } catch {
    return "unknown"; // e.g. app.request() in tests
  }
}

export interface RateLimitOptions {
  max: number;
  windowMs: number;
}

/**
 * Fixed-window rate limiting per client IP, stored in the database so limits
 * survive restarts and are shared by every process using the same database.
 */
export function rateLimit(
  db: Db,
  name: string,
  opts: RateLimitOptions & { trustProxyHops: number; clientIpHeader?: string; now: () => number },
): MiddlewareHandler {
  const hit = db.prepare(
    `INSERT INTO rate_limits (key, window_start, count) VALUES (?1, ?2, 1)
     ON CONFLICT(key) DO UPDATE SET
       count = CASE WHEN window_start + ?3 <= ?2 THEN 1 ELSE count + 1 END,
       window_start = CASE WHEN window_start + ?3 <= ?2 THEN ?2 ELSE window_start END
     RETURNING count, window_start`,
  );
  return async (c, next) => {
    const t = opts.now();
    const key = `${name}:${clientIp(c, opts.trustProxyHops, opts.clientIpHeader)}`;
    const { count, window_start } = hit.get(key, t, opts.windowMs) as {
      count: number;
      window_start: number;
    };
    if (count > opts.max) {
      c.header("Retry-After", String(Math.ceil((window_start + opts.windowMs - t) / 1000)));
      return jsonError(c, 429, "Too many attempts. Please wait and try again.");
    }
    await next();
  };
}

export function deleteExpiredRateLimits(db: Db, now: number): void {
  // Windows are at most a day long.
  db.prepare("DELETE FROM rate_limits WHERE window_start < ?").run(now - 24 * 60 * 60 * 1000);
}

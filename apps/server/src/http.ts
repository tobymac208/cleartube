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

function clientIp(c: Context, trustProxy: boolean): string {
  if (trustProxy) {
    const forwarded = c.req.header("x-forwarded-for")?.split(",")[0]?.trim();
    if (forwarded) return forwarded;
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
  trustProxy?: boolean;
  now?: () => number;
}

/** Fixed-window in-memory limiter. Fine for a single instance; swap for Redis when scaling out. */
export function rateLimit(name: string, opts: RateLimitOptions): MiddlewareHandler {
  const hits = new Map<string, { count: number; resetAt: number }>();
  const now = opts.now ?? Date.now;
  return async (c, next) => {
    const t = now();
    const key = `${name}:${clientIp(c, opts.trustProxy ?? false)}`;
    let entry = hits.get(key);
    if (!entry || entry.resetAt <= t) {
      entry = { count: 0, resetAt: t + opts.windowMs };
      hits.set(key, entry);
      if (hits.size > 10_000) {
        for (const [k, v] of hits) if (v.resetAt <= t) hits.delete(k);
      }
    }
    entry.count++;
    if (entry.count > opts.max) {
      c.header("Retry-After", String(Math.ceil((entry.resetAt - t) / 1000)));
      return jsonError(c, 429, "Too many attempts. Please wait and try again.");
    }
    await next();
  };
}

import { Hono } from "hono";
import { deleteCookie, setCookie } from "hono/cookie";
import type { Context } from "hono";
import { loginSchema, registerSchema, DAILY_LIMIT_DEFAULT } from "@cleartube/shared";
import { getDummyHash, hashPassword, verifyPassword } from "../auth/password";
import { createSession, deleteSession, SESSION_COOKIE } from "../auth/sessions";
import type { AppContext } from "../app";
import { jsonError, parseBody, rateLimit, requireAuth, type AppEnv } from "../http";
import { findUserByEmail, findUserRow, toUser } from "../users";
import { sendVerificationEmail } from "./account";

export function authRoutes(deps: AppContext) {
  const { db, now, config } = deps;
  const app = new Hono<AppEnv>();
  const limiter = rateLimit("auth", {
    max: deps.authRateLimit?.max ?? 10,
    windowMs: deps.authRateLimit?.windowMs ?? 15 * 60 * 1000,
    trustProxy: config.isProduction,
  });

  function startSession(c: Context, userId: number) {
    const { token, expiresAt } = createSession(db, userId, now().getTime());
    setCookie(c, SESSION_COOKIE, token, {
      httpOnly: true,
      secure: config.isProduction,
      sameSite: "Lax",
      path: "/",
      expires: new Date(expiresAt),
    });
  }

  app.post("/register", limiter, async (c) => {
    const body = await parseBody(c, registerSchema);
    if (!body.ok) return body.response;
    const { email, password, displayName, timezone } = body.data;

    if (findUserByEmail(db, email)) {
      return jsonError(c, 409, "An account with that email already exists");
    }
    const passwordHash = await hashPassword(password, deps.passwordParams);
    const result = db
      .prepare(
        "INSERT INTO users (email, password_hash, display_name, timezone, daily_limit) VALUES (?, ?, ?, ?, ?)",
      )
      .run(email, passwordHash, displayName, timezone ?? "UTC", DAILY_LIMIT_DEFAULT);
    const userId = Number(result.lastInsertRowid);
    sendVerificationEmail(deps, userId);
    startSession(c, userId);
    return c.json({ user: toUser(db, findUserRow(db, userId)!, now()) }, 201);
  });

  app.post("/login", limiter, async (c) => {
    const body = await parseBody(c, loginSchema);
    if (!body.ok) return body.response;
    const row = findUserByEmail(db, body.data.email);
    // Always run a hash comparison so response time doesn't reveal whether the account exists.
    const ok = await verifyPassword(
      body.data.password,
      row?.password_hash ?? (await getDummyHash()),
    );
    if (!row || !ok) return jsonError(c, 401, "Incorrect email or password");
    startSession(c, row.id);
    return c.json({ user: toUser(db, row, now()) });
  });

  app.post("/logout", requireAuth(db, now), (c) => {
    deleteSession(db, c.get("sessionToken"));
    deleteCookie(c, SESSION_COOKIE, { path: "/" });
    return c.body(null, 204);
  });

  app.get("/me", requireAuth(db, now), (c) => {
    const row = findUserRow(db, c.get("userId"));
    if (!row) return jsonError(c, 401, "Not signed in");
    return c.json({ user: toUser(db, row, now()) });
  });

  return app;
}

import { Hono } from "hono";
import { deleteCookie } from "hono/cookie";
import type { Context } from "hono";
import { loginSchema, registerSchema, DAILY_LIMIT_DEFAULT } from "@cleartube/shared";
import { getDummyHash, hashPassword, verifyPassword } from "../auth/password";
import { checkPassword } from "../auth/passwordPolicy";
import { clearFailures, lockedUntil, lockMessage, recordFailure } from "../auth/loginThrottle";
import { signInAttemptsNotice } from "../mail/templates";
import {
  deleteSession,
  SESSION_COOKIE,
  startSession as startSessionCookie,
} from "../auth/sessions";
import type { AppContext } from "../app";
import { jsonError, parseBody, requireAuth, type AppEnv } from "../http";
import { findUserByEmail, findUserRow, toUser } from "../users";
import { sendVerificationEmail } from "./account";

export function authRoutes(deps: AppContext) {
  const { db, now, config } = deps;
  const app = new Hono<AppEnv>();
  const registerLimiter = deps.limiter("register", { max: 5, windowMs: 60 * 60 * 1000 });
  const loginLimiter = deps.limiter("login", { max: 20, windowMs: 15 * 60 * 1000 });

  const lockedResponse = (c: Context, until: number, t: number) => {
    c.header("Retry-After", String(Math.ceil((until - t) / 1000)));
    return c.json({ error: lockMessage(until, t), locked: true }, 429);
  };

  const startSession = (c: Context, userId: number) =>
    startSessionCookie(c, db, userId, now().getTime(), config.isProduction);

  app.post("/register", registerLimiter, async (c) => {
    const body = await parseBody(c, registerSchema);
    if (!body.ok) return body.response;
    const { email, password, displayName, timezone, captchaToken, website } = body.data;
    if (website) {
      // Honeypot: a hidden field people never see. Only bots fill it in.
      deps.logger.info("sign-up honeypot triggered");
      return jsonError(c, 400, "We couldn't create that account");
    }
    if (deps.botCheck && !(await deps.botCheck.verify(captchaToken, "register"))) {
      return jsonError(c, 400, "Please complete the security check and try again");
    }

    if (findUserByEmail(db, email)) {
      return jsonError(c, 409, "An account with that email already exists");
    }
    const problem = await checkPassword(
      password,
      { email, displayName },
      { pwned: deps.pwned, logger: deps.logger },
    );
    if (problem) return jsonError(c, 400, problem, [{ path: "password", message: problem }]);
    const passwordHash = await hashPassword(password, deps.passwordParams);
    const result = db
      .prepare(
        `INSERT INTO users (email, password_hash, display_name, timezone, daily_limit, terms_accepted_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        email,
        passwordHash,
        displayName,
        timezone ?? "UTC",
        DAILY_LIMIT_DEFAULT,
        now().toISOString(),
      );
    const userId = Number(result.lastInsertRowid);
    sendVerificationEmail(deps, userId);
    startSession(c, userId);
    return c.json({ user: toUser(db, findUserRow(db, userId)!, now()) }, 201);
  });

  app.post("/login", loginLimiter, async (c) => {
    const body = await parseBody(c, loginSchema);
    if (!body.ok) return body.response;
    const email = body.data.email;
    const t = now().getTime();
    // Locked emails are refused before the password is checked, so guesses made
    // during a lock reveal nothing. Unknown emails lock the same way.
    const locked = lockedUntil(db, email, t);
    if (locked) return lockedResponse(c, locked, t);

    const row = findUserByEmail(db, email);
    // Always run a hash comparison so response time doesn't reveal whether the account exists.
    const ok = await verifyPassword(
      body.data.password,
      row?.password_hash ?? (await getDummyHash(deps.passwordParams)),
    );
    if (!row || !ok) {
      const failure = recordFailure(db, email, now().getTime());
      if (failure.notify && row) {
        deps.sendMail(signInAttemptsNotice(row.email, deps.appUrl("/forgot-password")));
      }
      if (failure.lockedUntil) return lockedResponse(c, failure.lockedUntil, now().getTime());
      return jsonError(c, 401, "Incorrect email or password");
    }
    clearFailures(db, email);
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

import { Hono } from "hono";
import { deleteCookie } from "hono/cookie";
import { confirmEmailSchema, forgotPasswordSchema, resetPasswordSchema } from "@cleartube/shared";
import { hashPassword } from "../auth/password";
import { checkPassword } from "../auth/passwordPolicy";
import { clearFailures } from "../auth/loginThrottle";
import { deleteUserSessions, SESSION_COOKIE } from "../auth/sessions";
import {
  consumeEmailToken,
  EMAIL_TOKEN_COOLDOWN_MS,
  issueEmailToken,
  lastIssuedAt,
  peekEmailToken,
  revokeEmailTokens,
} from "../auth/tokens";
import type { AppContext } from "../app";
import { transaction } from "../db";
import { jsonError, parseBody, requireAuth, type AppEnv } from "../http";
import { resetPasswordMessage, verifyEmailMessage } from "../mail/templates";
import { findUserByEmail, findUserRow, toUser } from "../users";

/** Send (or re-send) the email-verification link for a user. */
export function sendVerificationEmail(ctx: AppContext, userId: number): void {
  const row = findUserRow(ctx.db, userId);
  if (!row) return;
  const token = issueEmailToken(ctx.db, userId, "verify_email", ctx.now().getTime());
  ctx.sendMail(
    verifyEmailMessage(row.email, row.display_name, ctx.appUrl("/verify-email", { token })),
  );
}

/** Account recovery and verification endpoints, mounted under /api/auth. */
export function accountRoutes(ctx: AppContext) {
  const { db, now } = ctx;
  const app = new Hono<AppEnv>();
  const forgotLimiter = ctx.limiter("forgot", { max: 5, windowMs: 60 * 60 * 1000 });
  const tokenLimiter = ctx.limiter("email-token", { max: 10, windowMs: 15 * 60 * 1000 });

  /**
   * Always answers 202 with the same body whether or not the account exists, and
   * sends the email in the background, so neither the response nor its timing
   * reveals which addresses have accounts.
   */
  app.post("/password/forgot", forgotLimiter, async (c) => {
    const body = await parseBody(c, forgotPasswordSchema);
    if (!body.ok) return body.response;
    const accepted = () =>
      c.json({ message: "If an account exists for that email, we've sent a reset link." }, 202);
    // Honeypot hits get the normal answer, but nothing is sent.
    if (body.data.website) return accepted();
    if (ctx.botCheck && !(await ctx.botCheck.verify(body.data.captchaToken, "forgot"))) {
      return jsonError(c, 400, "Please complete the security check and try again");
    }
    const row = findUserByEmail(db, body.data.email);
    const t = now().getTime();
    if (row) {
      const last = lastIssuedAt(db, row.id, "reset_password");
      // Silently skip if a link was sent moments ago, to stop inbox flooding.
      if (last === null || t - last >= EMAIL_TOKEN_COOLDOWN_MS) {
        const token = issueEmailToken(db, row.id, "reset_password", t);
        ctx.sendMail(resetPasswordMessage(row.email, ctx.appUrl("/reset-password", { token })));
      }
    }
    return accepted();
  });

  /**
   * Set a new password from an emailed link. The token works once; every session
   * is signed out, and the email counts as verified (the person proved they
   * receive mail there). Pending email changes are cancelled too: one started by
   * someone who knew the old password must not survive recovery.
   */
  app.post("/password/reset", tokenLimiter, async (c) => {
    const body = await parseBody(c, resetPasswordSchema);
    if (!body.ok) return body.response;
    const invalidLink = () =>
      jsonError(c, 400, "This reset link is invalid or has expired. Please request a new one.");
    // Look the account up without using the link, so a rejected password can be retried.
    const owner = peekEmailToken(db, body.data.token, "reset_password", now().getTime());
    const ownerRow = owner === null ? undefined : findUserRow(db, owner);
    if (!ownerRow) return invalidLink();
    const problem = await checkPassword(
      body.data.password,
      { email: ownerRow.email, displayName: ownerRow.display_name },
      { pwned: ctx.pwned, logger: ctx.logger },
    );
    if (problem) return jsonError(c, 400, problem, [{ path: "password", message: problem }]);
    // Hash before the transaction: scrypt is slow and mustn't hold the write lock.
    const passwordHash = await hashPassword(body.data.password, ctx.passwordParams);
    const t = now().getTime();
    const userId = transaction(db, () => {
      const used = consumeEmailToken(db, body.data.token, ["reset_password"], t);
      if (!used) return null;
      db.prepare(
        `UPDATE users SET password_hash = ?,
           email_verified_at = COALESCE(email_verified_at, ?)
         WHERE id = ?`,
      ).run(passwordHash, new Date(t).toISOString(), used.userId);
      revokeEmailTokens(db, used.userId, ["reset_password", "change_email"], t);
      deleteUserSessions(db, used.userId);
      // Proving control of the inbox lifts any sign-in lock.
      clearFailures(db, ownerRow.email);
      return used.userId;
    });
    if (userId === null) {
      return jsonError(
        c,
        400,
        "This reset link is invalid or has expired. Please request a new one.",
      );
    }
    deleteCookie(c, SESSION_COOKIE, { path: "/" });
    return c.body(null, 204);
  });

  /** Confirm an email address: either verifying the sign-up address or completing a change. */
  app.post("/email/confirm", tokenLimiter, async (c) => {
    const body = await parseBody(c, confirmEmailSchema);
    if (!body.ok) return body.response;
    const t = now().getTime();
    const result = transaction(db, () => {
      const used = consumeEmailToken(db, body.data.token, ["verify_email", "change_email"], t);
      if (!used) return "invalid" as const;
      const verifiedAt = new Date(t).toISOString();
      if (used.purpose === "change_email" && used.newEmail) {
        const taken = findUserByEmail(db, used.newEmail);
        if (taken && taken.id !== used.userId) return "taken" as const;
        db.prepare("UPDATE users SET email = ?, email_verified_at = ? WHERE id = ?").run(
          used.newEmail,
          verifiedAt,
          used.userId,
        );
        // Links already sent to the old address must stop working.
        revokeEmailTokens(db, used.userId, ["reset_password", "verify_email", "change_email"], t);
      } else {
        db.prepare(
          "UPDATE users SET email_verified_at = COALESCE(email_verified_at, ?) WHERE id = ?",
        ).run(verifiedAt, used.userId);
      }
      return used.userId;
    });
    if (result === "invalid") {
      return jsonError(c, 400, "This link is invalid or has expired.");
    }
    if (result === "taken") {
      return jsonError(c, 409, "That email address is now used by another account.");
    }
    return c.json({ user: toUser(db, findUserRow(db, result)!, now()) });
  });

  /** Re-send the verification email for the signed-in account. */
  app.post("/email/verify/resend", requireAuth(db, now), (c) => {
    const userId = c.get("userId");
    const row = findUserRow(db, userId)!;
    if (row.email_verified_at) return jsonError(c, 409, "Your email is already verified.");
    const last = lastIssuedAt(db, userId, "verify_email");
    if (last !== null && now().getTime() - last < EMAIL_TOKEN_COOLDOWN_MS) {
      return jsonError(c, 429, "We just sent one. Please wait a minute before trying again.");
    }
    sendVerificationEmail(ctx, userId);
    return c.body(null, 202);
  });

  /** Sign out of every device, including this one. */
  app.post("/logout-all", requireAuth(db, now), (c) => {
    deleteUserSessions(db, c.get("userId"));
    deleteCookie(c, SESSION_COOKIE, { path: "/" });
    return c.body(null, 204);
  });

  return app;
}

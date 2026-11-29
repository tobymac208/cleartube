import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { Hono } from "hono";
import type { Passkey } from "@cleartube/shared";
import { passkeyFinishSchema, passkeyRegisterSchema } from "@cleartube/shared";
import type { AppContext } from "../app";
import { startSession } from "../auth/sessions";
import { clearFailures } from "../auth/loginThrottle";
import { newToken } from "../auth/tokens";
import type { Db } from "../db";
import { jsonError, parseBody, requireAuth, type AppEnv } from "../http";
import { findUserRow, toUser } from "../users";

/** A ceremony must finish within this long. */
const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const MAX_PASSKEYS = 10;

type Purpose = "register" | "login";

function storeChallenge(
  db: Db,
  challenge: string,
  purpose: Purpose,
  userId: number | null,
  now: number,
): string {
  const id = newToken();
  db.prepare("DELETE FROM webauthn_challenges WHERE expires_at <= ?").run(now);
  db.prepare(
    "INSERT INTO webauthn_challenges (id, user_id, challenge, purpose, expires_at) VALUES (?, ?, ?, ?, ?)",
  ).run(id, userId, challenge, purpose, now + CHALLENGE_TTL_MS);
  return id;
}

/** Single use: the challenge is deleted as it's read, whether or not it verifies. */
function takeChallenge(
  db: Db,
  id: string,
  purpose: Purpose,
  userId: number | null,
  now: number,
): string | null {
  const row = db
    .prepare(
      `DELETE FROM webauthn_challenges
       WHERE id = ? AND purpose = ? AND user_id IS ? AND expires_at > ?
       RETURNING challenge`,
    )
    .get(id, purpose, userId, now) as { challenge: string } | undefined;
  return row?.challenge ?? null;
}

interface PasskeyRow {
  id: string;
  user_id: number;
  public_key: Uint8Array;
  counter: number;
  transports: string;
  name: string;
  created_at: number;
  last_used_at: number | null;
}

function toPasskey(r: PasskeyRow): Passkey {
  return { id: r.id, name: r.name, createdAt: r.created_at, lastUsedAt: r.last_used_at };
}

/**
 * Passkeys (WebAuthn): passwordless sign-in with Face ID, Touch ID, Windows
 * Hello or a security key. The cryptography is handled by @simplewebauthn.
 */
export function passkeyRoutes(ctx: AppContext) {
  const { db, now, config, logger } = ctx;
  const expected = { expectedOrigin: config.appOrigin, expectedRPID: config.rpId };
  const app = new Hono<AppEnv>();
  const loginLimiter = ctx.limiter("passkey-login", { max: 20, windowMs: 15 * 60 * 1000 });

  // ---- Managing passkeys (signed in) ----

  const auth = requireAuth(db, now);

  app.get("/me/passkeys", auth, (c) => {
    const rows = db
      .prepare("SELECT * FROM passkeys WHERE user_id = ? ORDER BY created_at")
      .all(c.get("userId")) as unknown as PasskeyRow[];
    return c.json({ passkeys: rows.map(toPasskey) });
  });

  app.post("/me/passkeys/options", auth, async (c) => {
    const userId = c.get("userId");
    const row = findUserRow(db, userId)!;
    const existing = db
      .prepare("SELECT id, transports FROM passkeys WHERE user_id = ?")
      .all(userId) as { id: string; transports: string }[];
    if (existing.length >= MAX_PASSKEYS) {
      return jsonError(c, 400, `You can have at most ${MAX_PASSKEYS} passkeys`);
    }
    const options = await generateRegistrationOptions({
      rpName: "Melwroll",
      rpID: config.rpId,
      userName: row.email,
      userDisplayName: row.display_name,
      // Stable user handle stored in people's passkeys: keeps the app's former
      // name so existing passkeys keep matching. Never shown to anyone.
      userID: new TextEncoder().encode(`cleartube-user-${userId}`),
      attestationType: "none",
      // Don't let the same authenticator be registered twice.
      excludeCredentials: existing.map((p) => ({
        id: p.id,
        transports: JSON.parse(p.transports) as string[],
      })),
      // Discoverable credentials, so sign-in doesn't need the email first.
      authenticatorSelection: { residentKey: "required", userVerification: "preferred" },
    });
    const challengeId = storeChallenge(db, options.challenge, "register", userId, now().getTime());
    return c.json({ challengeId, options });
  });

  app.post("/me/passkeys", auth, async (c) => {
    const body = await parseBody(c, passkeyRegisterSchema);
    if (!body.ok) return body.response;
    const userId = c.get("userId");
    const challenge = takeChallenge(db, body.data.challengeId, "register", userId, now().getTime());
    if (!challenge) return jsonError(c, 400, "This request expired. Please try again.");

    let verification;
    try {
      verification = await verifyRegistrationResponse({
        response: body.data.response as unknown as RegistrationResponseJSON,
        expectedChallenge: challenge,
        ...expected,
      });
    } catch (err) {
      logger.warn("passkey registration rejected", { err });
      return jsonError(c, 400, "That passkey couldn't be verified");
    }
    if (!verification.verified) return jsonError(c, 400, "That passkey couldn't be verified");

    const { credential } = verification.registrationInfo;
    db.prepare(
      `INSERT INTO passkeys (id, user_id, public_key, counter, transports, name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      credential.id,
      userId,
      credential.publicKey,
      credential.counter,
      JSON.stringify(credential.transports ?? []),
      body.data.name ?? "Passkey",
      now().getTime(),
    );
    const row = db
      .prepare("SELECT * FROM passkeys WHERE id = ?")
      .get(credential.id) as unknown as PasskeyRow;
    return c.json({ passkey: toPasskey(row) }, 201);
  });

  app.delete("/me/passkeys/:id", auth, (c) => {
    const { changes } = db
      .prepare("DELETE FROM passkeys WHERE id = ? AND user_id = ?")
      .run(c.req.param("id"), c.get("userId"));
    if (changes === 0) return jsonError(c, 404, "Passkey not found");
    return c.body(null, 204);
  });

  // ---- Signing in with a passkey ----

  app.post("/auth/passkey/options", loginLimiter, async (c) => {
    // No allowCredentials: the authenticator offers whichever passkeys it holds.
    const options = await generateAuthenticationOptions({
      rpID: config.rpId,
      userVerification: "preferred",
    });
    const challengeId = storeChallenge(db, options.challenge, "login", null, now().getTime());
    return c.json({ challengeId, options });
  });

  app.post("/auth/passkey/login", loginLimiter, async (c) => {
    const body = await parseBody(c, passkeyFinishSchema);
    if (!body.ok) return body.response;
    const challenge = takeChallenge(db, body.data.challengeId, "login", null, now().getTime());
    if (!challenge) return jsonError(c, 400, "This request expired. Please try again.");

    const response = body.data.response as unknown as AuthenticationResponseJSON;
    const passkey = db.prepare("SELECT * FROM passkeys WHERE id = ?").get(response.id) as
      PasskeyRow | undefined;
    const failed = () => jsonError(c, 401, "That passkey isn't recognised");
    if (!passkey) return failed();

    let verification;
    try {
      verification = await verifyAuthenticationResponse({
        response,
        expectedChallenge: challenge,
        ...expected,
        credential: {
          id: passkey.id,
          publicKey: new Uint8Array(passkey.public_key),
          counter: passkey.counter,
          transports: JSON.parse(passkey.transports) as string[],
        },
      });
    } catch (err) {
      logger.warn("passkey sign-in rejected", { err });
      return failed();
    }
    if (!verification.verified) return failed();

    db.prepare("UPDATE passkeys SET counter = ?, last_used_at = ? WHERE id = ?").run(
      verification.authenticationInfo.newCounter,
      now().getTime(),
      passkey.id,
    );
    startSession(c, db, passkey.user_id, now().getTime(), config.isProduction);
    // A passkey sign-in isn't affected by password locks, and lifts them.
    const owner = findUserRow(db, passkey.user_id);
    if (owner) clearFailures(db, owner.email);
    return c.json({ user: toUser(db, findUserRow(db, passkey.user_id)!, now()) });
  });

  return app;
}

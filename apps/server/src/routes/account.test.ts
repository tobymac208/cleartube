import { describe, expect, it } from "vitest";
import { makeTestApp } from "../test/harness";

const EMAIL = "ada@example.com";
const PASSWORD = "correct horse battery";
const NEW_PASSWORD = "a brand new passphrase";

/** A fresh app with one signed-up, signed-in account. */
async function setup() {
  const t = makeTestApp();
  await t.signUp(EMAIL);
  return t;
}

describe("email verification", () => {
  it("sends a link on sign-up that verifies the address once", async () => {
    const t = await setup();
    expect((await t.request("GET", "/api/auth/me")).body.user.emailVerified).toBe(false);

    const mail = t.mailer.lastTo(EMAIL)!;
    expect(mail.subject).toMatch(/confirm your email/i);
    expect(mail.text).toContain("http://localhost:5173/verify-email?token=");
    const token = t.mailer.tokenFor(EMAIL)!;

    const ok = await t.request("POST", "/api/auth/email/confirm", { token });
    expect(ok.status).toBe(200);
    expect(ok.body.user.emailVerified).toBe(true);

    const again = await t.request("POST", "/api/auth/email/confirm", { token });
    expect(again.status).toBe(400);
  });

  it("works from a signed-out browser (links are often opened elsewhere)", async () => {
    const t = await setup();
    const token = t.mailer.tokenFor(EMAIL)!;
    t.clearCookies();
    expect((await t.request("POST", "/api/auth/email/confirm", { token })).status).toBe(200);
  });

  it("rejects expired links", async () => {
    const t = await setup();
    const token = t.mailer.tokenFor(EMAIL)!;
    t.setClock(new Date("2026-06-02T12:00:01Z")); // 24h + 1s later
    expect((await t.request("POST", "/api/auth/email/confirm", { token })).status).toBe(400);
  });

  it("re-sends with a cooldown, and only the newest link works", async () => {
    const t = await setup();
    const first = t.mailer.tokenFor(EMAIL)!;
    expect((await t.request("POST", "/api/auth/email/verify/resend")).status).toBe(429);

    t.setClock(new Date("2026-06-01T12:01:01Z"));
    expect((await t.request("POST", "/api/auth/email/verify/resend")).status).toBe(202);
    const second = t.mailer.tokenFor(EMAIL)!;
    expect(second).not.toBe(first);

    expect((await t.request("POST", "/api/auth/email/confirm", { token: first })).status).toBe(400);
    expect((await t.request("POST", "/api/auth/email/confirm", { token: second })).status).toBe(
      200,
    );
    expect((await t.request("POST", "/api/auth/email/verify/resend")).status).toBe(409);
  });

  it("never stores raw tokens", async () => {
    const t = await setup();
    const token = t.mailer.tokenFor(EMAIL)!;
    const rows = t.db.prepare("SELECT token_hash FROM email_tokens").all() as {
      token_hash: string;
    }[];
    expect(rows.length).toBe(1);
    expect(rows[0]!.token_hash).not.toContain(token);
  });
});

describe("link token hygiene", () => {
  it("sends Referrer-Policy: no-referrer so tokens in URLs don't leak to other sites", async () => {
    const t = makeTestApp();
    const res = await t.app.request("/api/health");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
  });
});

describe("password reset", () => {
  it("gives the same answer for known and unknown emails, and only mails real accounts", async () => {
    const t = await setup();
    t.clearCookies();
    const sentBefore = t.mailer.sent.length;

    const known = await t.request("POST", "/api/auth/password/forgot", { email: EMAIL });
    const unknown = await t.request("POST", "/api/auth/password/forgot", {
      email: "nobody@example.com",
    });
    expect(known.status).toBe(202);
    expect(unknown.status).toBe(202);
    expect(known.body).toEqual(unknown.body);

    expect(t.mailer.sent.length).toBe(sentBefore + 1);
    expect(t.mailer.lastTo(EMAIL)!.subject).toMatch(/reset your/i);
    expect(t.mailer.lastTo("nobody@example.com")).toBeUndefined();
  });

  it("resets the password once, signs out every session, and verifies the email", async () => {
    const t = await setup();
    const oldSession = (await t.request("GET", "/api/auth/me")).status;
    expect(oldSession).toBe(200);
    const cookieBefore = t.db.prepare("SELECT COUNT(*) AS n FROM sessions").get() as { n: number };
    expect(cookieBefore.n).toBe(1);

    await t.request("POST", "/api/auth/password/forgot", { email: EMAIL });
    const token = t.mailer.tokenFor(EMAIL)!;

    const reset = await t.request("POST", "/api/auth/password/reset", {
      token,
      password: NEW_PASSWORD,
    });
    expect(reset.status).toBe(204);
    expect(t.db.prepare("SELECT COUNT(*) AS n FROM sessions").get()).toEqual({ n: 0 });
    expect((await t.request("GET", "/api/auth/me")).status).toBe(401);

    // Single use.
    expect(
      (await t.request("POST", "/api/auth/password/reset", { token, password: "yet another one" }))
        .status,
    ).toBe(400);

    expect(
      (await t.request("POST", "/api/auth/login", { email: EMAIL, password: PASSWORD })).status,
    ).toBe(401);
    const login = await t.request("POST", "/api/auth/login", {
      email: EMAIL,
      password: NEW_PASSWORD,
    });
    expect(login.status).toBe(200);
    expect(login.body.user.emailVerified).toBe(true);
  });

  it("expires reset links after an hour", async () => {
    const t = await setup();
    await t.request("POST", "/api/auth/password/forgot", { email: EMAIL });
    const token = t.mailer.tokenFor(EMAIL)!;
    t.setClock(new Date("2026-06-01T13:00:01Z"));
    const r = await t.request("POST", "/api/auth/password/reset", {
      token,
      password: NEW_PASSWORD,
    });
    expect(r.status).toBe(400);
  });

  it("won't accept a verification token as a reset token", async () => {
    const t = await setup();
    const verifyToken = t.mailer.tokenFor(EMAIL)!;
    const r = await t.request("POST", "/api/auth/password/reset", {
      token: verifyToken,
      password: NEW_PASSWORD,
    });
    expect(r.status).toBe(400);
  });

  it("throttles repeat requests so an inbox can't be flooded", async () => {
    const t = await setup();
    const before = t.mailer.sent.length;
    await t.request("POST", "/api/auth/password/forgot", { email: EMAIL });
    await t.request("POST", "/api/auth/password/forgot", { email: EMAIL });
    expect(t.mailer.sent.length).toBe(before + 1);
  });

  it("enforces the password policy on the new password", async () => {
    const t = await setup();
    await t.request("POST", "/api/auth/password/forgot", { email: EMAIL });
    const token = t.mailer.tokenFor(EMAIL)!;
    expect(
      (await t.request("POST", "/api/auth/password/reset", { token, password: "short" })).status,
    ).toBe(400);
    // The rejected attempt didn't burn the token.
    expect(
      (await t.request("POST", "/api/auth/password/reset", { token, password: NEW_PASSWORD }))
        .status,
    ).toBe(204);
  });
});

describe("change password", () => {
  it("requires the current password, keeps this session, and signs out others", async () => {
    const t = await setup();
    // A second device.
    const otherDevice = await t.app.request("/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost:5173" },
      body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
    });
    const otherCookie = otherDevice.headers.get("set-cookie")!.split(";")[0]!;

    expect(
      (
        await t.request("POST", "/api/me/password", {
          currentPassword: "wrong password",
          newPassword: NEW_PASSWORD,
        })
      ).status,
    ).toBe(403);

    const r = await t.request("POST", "/api/me/password", {
      currentPassword: PASSWORD,
      newPassword: NEW_PASSWORD,
    });
    expect(r.status).toBe(204);
    expect((await t.request("GET", "/api/auth/me")).status).toBe(200);
    expect(
      (await t.request("GET", "/api/auth/me", undefined, { cookie: otherCookie })).status,
    ).toBe(401);
    expect(t.mailer.lastTo(EMAIL)!.subject).toMatch(/password was changed/i);
  });

  it("voids outstanding reset links", async () => {
    const t = await setup();
    await t.request("POST", "/api/auth/password/forgot", { email: EMAIL });
    const resetToken = t.mailer.tokenFor(EMAIL)!;
    await t.request("POST", "/api/me/password", {
      currentPassword: PASSWORD,
      newPassword: NEW_PASSWORD,
    });
    expect(
      (
        await t.request("POST", "/api/auth/password/reset", {
          token: resetToken,
          password: "attacker password",
        })
      ).status,
    ).toBe(400);
  });
});

describe("change email", () => {
  const NEW_EMAIL = "ada@new.example";

  it("only changes the email once the new address confirms, and tells the old one", async () => {
    const t = await setup();
    expect(
      (await t.request("POST", "/api/me/email", { newEmail: NEW_EMAIL, password: "wrong one" }))
        .status,
    ).toBe(403);

    const r = await t.request("POST", "/api/me/email", { newEmail: NEW_EMAIL, password: PASSWORD });
    expect(r.status).toBe(202);
    expect(r.body.user).toMatchObject({ email: EMAIL, pendingEmail: NEW_EMAIL });
    expect(t.mailer.lastTo(EMAIL)!.text).toContain(NEW_EMAIL);

    const token = t.mailer.tokenFor(NEW_EMAIL)!;
    const confirmed = await t.request("POST", "/api/auth/email/confirm", { token });
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.user).toMatchObject({
      email: NEW_EMAIL,
      emailVerified: true,
      pendingEmail: null,
    });

    t.clearCookies();
    expect(
      (await t.request("POST", "/api/auth/login", { email: NEW_EMAIL, password: PASSWORD })).status,
    ).toBe(200);
    expect(
      (await t.request("POST", "/api/auth/login", { email: EMAIL, password: PASSWORD })).status,
    ).toBe(401);
  });

  it("rejects an address that belongs to another account, even if taken after requesting", async () => {
    const t = await setup();
    await t.request("POST", "/api/me/email", { newEmail: NEW_EMAIL, password: PASSWORD });
    const token = t.mailer.tokenFor(NEW_EMAIL)!;

    // Someone else registers the address before the link is clicked.
    t.clearCookies();
    await t.signUp(NEW_EMAIL, []);
    expect((await t.request("POST", "/api/auth/email/confirm", { token })).status).toBe(409);

    // And it can't be requested once taken.
    t.clearCookies();
    await t.request("POST", "/api/auth/login", { email: EMAIL, password: PASSWORD });
    expect(
      (await t.request("POST", "/api/me/email", { newEmail: NEW_EMAIL, password: PASSWORD }))
        .status,
    ).toBe(409);
  });

  it("cancelling doesn't reset the resend cooldown (no inbox flooding)", async () => {
    const t = await setup();
    await t.request("POST", "/api/me/email", { newEmail: NEW_EMAIL, password: PASSWORD });
    await t.request("DELETE", "/api/me/email/pending");
    const again = await t.request("POST", "/api/me/email", {
      newEmail: NEW_EMAIL,
      password: PASSWORD,
    });
    expect(again.status).toBe(429);
    expect(t.mailer.sent.filter((m) => m.to === NEW_EMAIL)).toHaveLength(1);

    t.setClock(new Date("2026-06-01T12:01:01Z"));
    expect(
      (await t.request("POST", "/api/me/email", { newEmail: NEW_EMAIL, password: PASSWORD }))
        .status,
    ).toBe(202);
  });

  it("can be cancelled", async () => {
    const t = await setup();
    await t.request("POST", "/api/me/email", { newEmail: NEW_EMAIL, password: PASSWORD });
    const token = t.mailer.tokenFor(NEW_EMAIL)!;
    const r = await t.request("DELETE", "/api/me/email/pending");
    expect(r.body.user.pendingEmail).toBeNull();
    expect((await t.request("POST", "/api/auth/email/confirm", { token })).status).toBe(400);
  });
});

describe("sign out everywhere", () => {
  it("revokes every session, including this one", async () => {
    const t = await setup();
    await t.app.request("/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost:5173" },
      body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
    });
    expect(t.db.prepare("SELECT COUNT(*) AS n FROM sessions").get()).toEqual({ n: 2 });
    expect((await t.request("POST", "/api/auth/logout-all")).status).toBe(204);
    expect(t.db.prepare("SELECT COUNT(*) AS n FROM sessions").get()).toEqual({ n: 0 });
    expect((await t.request("GET", "/api/auth/me")).status).toBe(401);
  });
});

describe("credential changes revoke outstanding links", () => {
  const ATTACKER_EMAIL = "attacker@evil.example";

  /** An attacker who knows the current password starts moving the account to their address. */
  async function attackerStartsEmailChange(t: Awaited<ReturnType<typeof setup>>) {
    const r = await t.request("POST", "/api/me/email", {
      newEmail: ATTACKER_EMAIL,
      password: PASSWORD,
    });
    expect(r.status).toBe(202);
    return t.mailer.tokenFor(ATTACKER_EMAIL)!;
  }

  it("a password reset cancels a pending email change", async () => {
    const t = await setup();
    const attackerToken = await attackerStartsEmailChange(t);

    t.setClock(new Date("2026-06-01T12:05:00Z"));
    await t.request("POST", "/api/auth/password/forgot", { email: EMAIL });
    await t.request("POST", "/api/auth/password/reset", {
      token: t.mailer.tokenFor(EMAIL)!,
      password: NEW_PASSWORD,
    });

    expect(
      (await t.request("POST", "/api/auth/email/confirm", { token: attackerToken })).status,
    ).toBe(400);
    const { email } = t.db.prepare("SELECT email FROM users").get() as { email: string };
    expect(email).toBe(EMAIL);
  });

  it("a password change cancels a pending email change", async () => {
    const t = await setup();
    const attackerToken = await attackerStartsEmailChange(t);
    await t.request("POST", "/api/me/password", {
      currentPassword: PASSWORD,
      newPassword: NEW_PASSWORD,
    });
    expect(
      (await t.request("POST", "/api/auth/email/confirm", { token: attackerToken })).status,
    ).toBe(400);
  });

  it("an email change voids reset links sent to the old address", async () => {
    const t = await setup();
    await t.request("POST", "/api/auth/password/forgot", { email: EMAIL });
    const oldResetLink = t.mailer.tokenFor(EMAIL)!;

    await t.request("POST", "/api/me/email", { newEmail: "ada@new.example", password: PASSWORD });
    await t.request("POST", "/api/auth/email/confirm", {
      token: t.mailer.tokenFor("ada@new.example")!,
    });

    expect(
      (
        await t.request("POST", "/api/auth/password/reset", {
          token: oldResetLink,
          password: "attacker password",
        })
      ).status,
    ).toBe(400);

    // A reset link sent to the new address afterwards still works.
    t.setClock(new Date("2026-06-01T12:05:00Z"));
    await t.request("POST", "/api/auth/password/forgot", { email: "ada@new.example" });
    expect(
      (
        await t.request("POST", "/api/auth/password/reset", {
          token: t.mailer.tokenFor("ada@new.example")!,
          password: NEW_PASSWORD,
        })
      ).status,
    ).toBe(204);
  });

  it("two simultaneous password changes can't overwrite each other", async () => {
    const t = await setup();
    const [a, b] = await Promise.all([
      t.request("POST", "/api/me/password", {
        currentPassword: PASSWORD,
        newPassword: "first new passphrase",
      }),
      t.request("POST", "/api/me/password", {
        currentPassword: PASSWORD,
        newPassword: "second new passphrase",
      }),
    ]);
    expect([a.status, b.status].sort()).toEqual([204, 409]);
    expect((await t.request("GET", "/api/auth/me")).status).toBe(200);

    const winner = a.status === 204 ? "first new passphrase" : "second new passphrase";
    t.clearCookies();
    expect(
      (await t.request("POST", "/api/auth/login", { email: EMAIL, password: winner })).status,
    ).toBe(200);
  });

  it("an early repeat email-change request is refused without voiding the first link", async () => {
    const t = await setup();
    await t.request("POST", "/api/me/email", { newEmail: "ada@new.example", password: PASSWORD });
    const first = t.mailer.tokenFor("ada@new.example")!;
    const repeat = await t.request("POST", "/api/me/email", {
      newEmail: "ada@new.example",
      password: PASSWORD,
    });
    expect(repeat.status).toBe(429);
    expect((await t.request("POST", "/api/auth/email/confirm", { token: first })).status).toBe(200);
  });
});

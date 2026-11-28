/**
 * Races between a slow password check and a concurrent credential change. The
 * password check is wrapped so a test can run "the other request" at exactly the
 * moment the first request is waiting on it, making the interleaving deterministic.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import type * as PasswordModule from "../auth/password";
import { makeTestApp } from "../test/harness";

const hooks: { duringVerify?: () => void } = {};

vi.mock("../auth/password", async (importOriginal) => {
  const actual = await importOriginal<typeof PasswordModule>();
  return {
    ...actual,
    async verifyPassword(password: string, stored: string) {
      const ok = await actual.verifyPassword(password, stored);
      const hook = hooks.duringVerify;
      hooks.duringVerify = undefined; // fire once
      hook?.();
      return ok;
    },
  };
});

afterEach(() => {
  hooks.duringVerify = undefined;
});

const EMAIL = "ada@example.com";
const PASSWORD = "correct horse battery";

/** What a password reset does to the account, applied mid-request. */
function simulateResetBy(t: ReturnType<typeof makeTestApp>) {
  return () => {
    t.db.prepare("UPDATE users SET password_hash = 'reset-by-owner'").run();
    t.db.prepare("DELETE FROM email_tokens WHERE used_at IS NULL").run();
    t.db.prepare("DELETE FROM sessions").run();
  };
}

describe("stale authorization after a concurrent password reset", () => {
  it("doesn't issue an email-change link once the owner has reset the password", async () => {
    const t = makeTestApp();
    await t.signUp(EMAIL);
    hooks.duringVerify = simulateResetBy(t);

    const r = await t.request("POST", "/api/me/email", {
      newEmail: "attacker@evil.example",
      password: PASSWORD,
    });
    expect(r.status).toBe(401);
    expect(t.mailer.lastTo("attacker@evil.example")).toBeUndefined();
    const { n } = t.db
      .prepare("SELECT COUNT(*) AS n FROM email_tokens WHERE purpose = 'change_email'")
      .get() as { n: number };
    expect(n).toBe(0);
  });

  it("doesn't delete the account once the owner has reset the password", async () => {
    const t = makeTestApp();
    await t.signUp(EMAIL);
    hooks.duringVerify = simulateResetBy(t);

    const r = await t.request("DELETE", "/api/me", { password: PASSWORD });
    expect(r.status).toBe(401);
    expect(t.db.prepare("SELECT COUNT(*) AS n FROM users").get()).toEqual({ n: 1 });
  });

  it("doesn't change the password once the owner has reset it", async () => {
    const t = makeTestApp();
    await t.signUp(EMAIL);
    hooks.duringVerify = simulateResetBy(t);

    const r = await t.request("POST", "/api/me/password", {
      currentPassword: PASSWORD,
      newPassword: "attacker passphrase",
    });
    // The reset also signed out every session, which is caught first.
    expect(r.status).toBe(401);
    const { password_hash } = t.db.prepare("SELECT password_hash FROM users").get() as {
      password_hash: string;
    };
    expect(password_hash).toBe("reset-by-owner");
  });

  it("doesn't change the password if this session was signed out meanwhile", async () => {
    const t = makeTestApp();
    await t.signUp(EMAIL);
    const before = t.db.prepare("SELECT password_hash FROM users").get();
    // "Sign out everywhere" from another device: sessions go, password stays the same.
    hooks.duringVerify = () => t.db.prepare("DELETE FROM sessions").run();

    const r = await t.request("POST", "/api/me/password", {
      currentPassword: PASSWORD,
      newPassword: "attacker passphrase",
    });
    expect(r.status).toBe(401);
    expect(t.db.prepare("SELECT password_hash FROM users").get()).toEqual(before);
  });
});

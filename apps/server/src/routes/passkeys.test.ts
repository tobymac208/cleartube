/**
 * Passkey flow logic. The WebAuthn signature checks are mocked here (the browser
 * end-to-end test runs the real cryptography with a virtual authenticator).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as WebAuthn from "@simplewebauthn/server";
import { makeTestApp } from "../test/harness";

const verify = vi.hoisted(() => ({ registration: vi.fn(), authentication: vi.fn() }));

vi.mock("@simplewebauthn/server", async (importOriginal) => {
  const actual = await importOriginal<typeof WebAuthn>();
  return {
    ...actual,
    verifyRegistrationResponse: verify.registration,
    verifyAuthenticationResponse: verify.authentication,
  };
});

const CRED = "cred-abc";

beforeEach(() => {
  verify.registration.mockReset().mockResolvedValue({
    verified: true,
    registrationInfo: {
      credential: {
        id: CRED,
        publicKey: new Uint8Array([1, 2, 3]),
        counter: 0,
        transports: ["internal"],
      },
    },
  });
  verify.authentication.mockReset().mockResolvedValue({
    verified: true,
    authenticationInfo: { newCounter: 5 },
  });
});

type T = ReturnType<typeof makeTestApp>;

async function addPasskey(t: T, name = "Laptop") {
  const opts = await t.request("POST", "/api/me/passkeys/options");
  expect(opts.status).toBe(200);
  return t.request("POST", "/api/me/passkeys", {
    challengeId: opts.body.challengeId,
    response: { id: CRED },
    name,
  });
}

describe("registering a passkey", () => {
  it("issues discoverable-credential options bound to this site", async () => {
    const t = makeTestApp();
    await t.signUp();
    const { body } = await t.request("POST", "/api/me/passkeys/options");
    expect(body.options.rp).toEqual({ name: "ClearTube", id: "localhost" });
    expect(body.options.authenticatorSelection.residentKey).toBe("required");
    expect(body.options.user.name).toBe("ada@example.com");
  });

  it("verifies against the issued challenge and this origin, then lists it", async () => {
    const t = makeTestApp();
    await t.signUp();
    const r = await addPasskey(t);
    expect(r.status).toBe(201);
    expect(r.body.passkey).toMatchObject({ id: CRED, name: "Laptop", lastUsedAt: null });

    const args = verify.registration.mock.calls[0]![0];
    expect(args).toMatchObject({
      expectedOrigin: "http://localhost:5173",
      expectedRPID: "localhost",
    });
    expect(typeof args.expectedChallenge).toBe("string");

    expect((await t.request("GET", "/api/me/passkeys")).body.passkeys).toHaveLength(1);
  });

  it("uses each challenge once", async () => {
    const t = makeTestApp();
    await t.signUp();
    const { body } = await t.request("POST", "/api/me/passkeys/options");
    const finish = () =>
      t.request("POST", "/api/me/passkeys", {
        challengeId: body.challengeId,
        response: { id: CRED },
      });
    expect((await finish()).status).toBe(201);
    expect((await finish()).status).toBe(400);
  });

  it("rejects expired challenges and failed verification", async () => {
    const t = makeTestApp();
    await t.signUp();
    const { body } = await t.request("POST", "/api/me/passkeys/options");
    t.setClock(new Date("2026-06-01T12:05:01Z"));
    expect(
      (
        await t.request("POST", "/api/me/passkeys", {
          challengeId: body.challengeId,
          response: { id: CRED },
        })
      ).status,
    ).toBe(400);

    verify.registration.mockResolvedValue({ verified: false });
    expect((await addPasskey(t)).status).toBe(400);
    expect((await t.request("GET", "/api/me/passkeys")).body.passkeys).toEqual([]);
  });

  it("won't let one account finish another account's registration", async () => {
    const t = makeTestApp();
    await t.signUp("ada@example.com");
    const { body } = await t.request("POST", "/api/me/passkeys/options");
    t.clearCookies();
    await t.signUp("eve@example.com");
    const r = await t.request("POST", "/api/me/passkeys", {
      challengeId: body.challengeId,
      response: { id: CRED },
    });
    expect(r.status).toBe(400);
  });

  it("requires a session", async () => {
    const t = makeTestApp();
    expect((await t.request("POST", "/api/me/passkeys/options")).status).toBe(401);
  });
});

describe("signing in with a passkey", () => {
  async function signedOutWithPasskey() {
    const t = makeTestApp();
    await t.signUp();
    await addPasskey(t);
    await t.request("POST", "/api/auth/logout");
    return t;
  }

  it("starts a session and updates the signature counter", async () => {
    const t = await signedOutWithPasskey();
    const { body } = await t.request("POST", "/api/auth/passkey/options");
    expect(body.options.rpId).toBe("localhost");
    expect(body.options.allowCredentials ?? []).toEqual([]);

    const r = await t.request("POST", "/api/auth/passkey/login", {
      challengeId: body.challengeId,
      response: { id: CRED },
    });
    expect(r.status).toBe(200);
    expect(r.body.user.email).toBe("ada@example.com");
    expect((await t.request("GET", "/api/auth/me")).status).toBe(200);

    const args = verify.authentication.mock.calls[0]![0];
    expect(args.credential).toMatchObject({ id: CRED, counter: 0 });
    const row = t.db.prepare("SELECT counter, last_used_at FROM passkeys").get() as {
      counter: number;
      last_used_at: number;
    };
    expect(row.counter).toBe(5);
    expect(row.last_used_at).not.toBeNull();
  });

  it("rejects unknown passkeys, failed signatures, and reused challenges", async () => {
    const t = await signedOutWithPasskey();
    const attempt = async (id: string) => {
      const { body } = await t.request("POST", "/api/auth/passkey/options");
      return t.request("POST", "/api/auth/passkey/login", {
        challengeId: body.challengeId,
        response: { id },
      });
    };
    expect((await attempt("someone-else")).status).toBe(401);

    verify.authentication.mockRejectedValueOnce(new Error("bad signature"));
    expect((await attempt(CRED)).status).toBe(401);
    expect((await t.request("GET", "/api/auth/me")).status).toBe(401);

    const { body } = await t.request("POST", "/api/auth/passkey/options");
    const finish = () =>
      t.request("POST", "/api/auth/passkey/login", {
        challengeId: body.challengeId,
        response: { id: CRED },
      });
    expect((await finish()).status).toBe(200);
    expect((await finish()).status).toBe(400);
  });
});

describe("removing a passkey", () => {
  it("only removes your own", async () => {
    const t = makeTestApp();
    await t.signUp("ada@example.com");
    await addPasskey(t);
    t.clearCookies();
    await t.signUp("eve@example.com");
    expect((await t.request("DELETE", `/api/me/passkeys/${CRED}`)).status).toBe(404);

    t.clearCookies();
    await t.request("POST", "/api/auth/login", {
      email: "ada@example.com",
      password: "correct horse battery",
    });
    expect((await t.request("DELETE", `/api/me/passkeys/${CRED}`)).status).toBe(204);
    expect((await t.request("GET", "/api/me/passkeys")).body.passkeys).toEqual([]);
  });
});

import { describe, expect, it } from "vitest";
import { makeTestApp } from "../test/harness";

const creds = { email: "ada@example.com", password: "correct horse battery" };

describe("auth", () => {
  it("registers, keeps the session, logs out and logs back in", async () => {
    const t = makeTestApp();
    const reg = await t.request("POST", "/api/auth/register", { ...creds, displayName: "Ada" });
    expect(reg.status).toBe(201);
    expect(reg.body.user).toMatchObject({ email: "ada@example.com", dailyLimit: 50, topics: [] });
    expect(reg.body.user).not.toHaveProperty("password_hash");

    const cookie = reg.headers.get("set-cookie")!;
    expect(cookie).toMatch(/ct_session=/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);

    expect((await t.request("GET", "/api/auth/me")).status).toBe(200);
    expect((await t.request("POST", "/api/auth/logout")).status).toBe(204);
    expect((await t.request("GET", "/api/auth/me")).status).toBe(401);

    const login = await t.request("POST", "/api/auth/login", creds);
    expect(login.status).toBe(200);
    expect((await t.request("GET", "/api/auth/me")).body.user.displayName).toBe("Ada");
  });

  it("treats email case-insensitively and rejects duplicates", async () => {
    const t = makeTestApp();
    await t.request("POST", "/api/auth/register", { ...creds, displayName: "Ada" });
    t.clearCookies();
    const dup = await t.request("POST", "/api/auth/register", {
      ...creds,
      email: "ADA@example.com",
      displayName: "Imposter",
    });
    expect(dup.status).toBe(409);
    expect(
      (await t.request("POST", "/api/auth/login", { ...creds, email: "Ada@Example.COM" })).status,
    ).toBe(200);
  });

  it("gives the same error for a wrong password and an unknown account", async () => {
    const t = makeTestApp();
    await t.request("POST", "/api/auth/register", { ...creds, displayName: "Ada" });
    t.clearCookies();
    const wrong = await t.request("POST", "/api/auth/login", {
      ...creds,
      password: "nope nope nope",
    });
    const unknown = await t.request("POST", "/api/auth/login", {
      ...creds,
      email: "who@example.com",
    });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body).toEqual(unknown.body);
  });

  it("validates input", async () => {
    const t = makeTestApp();
    const r = await t.request("POST", "/api/auth/register", {
      email: "not-an-email",
      password: "short",
      displayName: "",
    });
    expect(r.status).toBe(400);
    expect(r.body.details.map((d: { path: string }) => d.path)).toEqual(
      expect.arrayContaining(["email", "password", "displayName"]),
    );
    expect((await t.request("POST", "/api/auth/login", undefined)).status).toBe(400);
  });

  it("rejects a forged or expired session cookie", async () => {
    const t = makeTestApp();
    expect(
      (await t.request("GET", "/api/auth/me", undefined, { cookie: "ct_session=forged" })).status,
    ).toBe(401);

    await t.request("POST", "/api/auth/register", { ...creds, displayName: "Ada" });
    t.setClock(new Date("2026-08-01T12:00:00Z")); // > 30 days later
    expect((await t.request("GET", "/api/auth/me")).status).toBe(401);
  });

  it("rate limits repeated login attempts", async () => {
    const t = makeTestApp({ authRateLimit: { max: 3, windowMs: 60_000 } });
    for (let i = 0; i < 3; i++) {
      expect((await t.request("POST", "/api/auth/login", creds)).status).toBe(401);
    }
    const blocked = await t.request("POST", "/api/auth/login", creds);
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("retry-after")).toBeTruthy();
  });

  it("rejects cross-site form posts", async () => {
    const t = makeTestApp();
    const res = await t.app.request("/api/auth/login", {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        origin: "https://evil.example",
      },
      body: "email=a&password=b",
    });
    expect(res.status).toBe(403);
  });

  it("requires a session for protected routes", async () => {
    const t = makeTestApp();
    for (const [method, path] of [
      ["GET", "/api/feed"],
      ["GET", "/api/me/interests"],
      ["PATCH", "/api/me/settings"],
      ["POST", "/api/auth/logout"],
    ] as const) {
      expect((await t.request(method, path)).status, `${method} ${path}`).toBe(401);
    }
  });

  it("deletes the account and everything in it after confirming the password", async () => {
    const t = makeTestApp();
    await t.signUp();
    expect((await t.request("DELETE", "/api/me", { password: "wrong password" })).status).toBe(403);
    expect((await t.request("DELETE", "/api/me", { password: creds.password })).status).toBe(204);
    expect((await t.request("GET", "/api/auth/me")).status).toBe(401);
    for (const table of ["users", "sessions", "user_topics"]) {
      const { n } = t.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number };
      expect(n, table).toBe(0);
    }
  });
});

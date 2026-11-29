import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { TurnstileVerifier, type BotCheck } from "../auth/turnstile";
import { openDb } from "../db";
import { clientIp, rateLimit } from "../http";
import { makeTestApp, testConfig } from "../test/harness";

const EMAIL = "ada@example.com";
const PASSWORD = "correct horse battery";
type T = ReturnType<typeof makeTestApp>;
const login = (t: T, password: string, email = EMAIL) =>
  t.request("POST", "/api/auth/login", { email, password });

describe("per-account lockout after wrong passwords", () => {
  it("locks after 5 wrong passwords with escalating waits, and refuses even the right password", async () => {
    const t = makeTestApp();
    await t.signUp(EMAIL);
    t.clearCookies();
    for (let i = 0; i < 4; i++) expect((await login(t, "wrong guess number x")).status).toBe(401);
    const fifth = await login(t, "wrong guess number x");
    expect(fifth.status).toBe(429);
    expect(fifth.body).toMatchObject({ locked: true });
    expect(fifth.body.error).toMatch(/1 minute/);
    expect((await login(t, PASSWORD)).status).toBe(429);

    t.setClock(new Date("2026-06-01T12:01:01Z"));
    const sixth = await login(t, "wrong guess number x");
    expect(sixth.status).toBe(429);
    expect(sixth.body.error).toMatch(/5 minutes/);

    t.setClock(new Date("2026-06-01T12:06:02Z"));
    expect((await login(t, PASSWORD)).status).toBe(200);
    // Success clears the count: one wrong password is back to a plain 401.
    t.clearCookies();
    expect((await login(t, "wrong guess number x")).status).toBe(401);
  });

  it("treats unknown emails exactly the same (no account discovery)", async () => {
    const t = makeTestApp();
    for (let i = 0; i < 4; i++) await login(t, "wrong guess number x", "nobody@example.com");
    const r = await login(t, "wrong guess number x", "nobody@example.com");
    expect(r.status).toBe(429);
    expect(r.body.locked).toBe(true);
  });

  it("emails the real owner once when a lock starts", async () => {
    const t = makeTestApp();
    await t.signUp(EMAIL);
    t.clearCookies();
    const before = t.mailer.sent.length;
    for (let i = 0; i < 5; i++) await login(t, "wrong guess number x");
    t.setClock(new Date("2026-06-01T12:30:00Z"));
    for (let i = 0; i < 3; i++) await login(t, "wrong guess number x");
    const notices = t.mailer.sent.slice(before).filter((m) => /failed sign-in/i.test(m.subject));
    expect(notices).toHaveLength(1);
    expect(notices[0]!.to).toBe(EMAIL);
    expect(notices[0]!.text).toContain("/forgot-password");
  });

  it("is lifted by a password reset", async () => {
    const t = makeTestApp();
    await t.signUp(EMAIL);
    t.clearCookies();
    for (let i = 0; i < 5; i++) await login(t, "wrong guess number x");
    await t.request("POST", "/api/auth/password/forgot", { email: EMAIL });
    await t.request("POST", "/api/auth/password/reset", {
      token: t.mailer.tokenFor(EMAIL)!,
      password: "quiet maple lantern river",
    });
    expect((await login(t, "quiet maple lantern river")).status).toBe(200);
  });

  it("keeps the once-a-day notice limit after the owner signs in", async () => {
    const t = makeTestApp();
    await t.signUp(EMAIL);
    t.clearCookies();
    const notices = () => t.mailer.sent.filter((m) => /failed sign-in/i.test(m.subject)).length;
    for (let i = 0; i < 5; i++) await login(t, "wrong guess number x");
    t.setClock(new Date("2026-06-01T12:02:00Z"));
    expect((await login(t, PASSWORD)).status).toBe(200);
    t.clearCookies();
    for (let i = 0; i < 5; i++) await login(t, "wrong guess number x");
    expect(notices()).toBe(1);
  });

  it("forgets old failures after a day", async () => {
    const t = makeTestApp();
    await t.signUp(EMAIL);
    t.clearCookies();
    for (let i = 0; i < 4; i++) await login(t, "wrong guess number x");
    t.setClock(new Date("2026-06-02T12:00:01Z"));
    expect((await login(t, "wrong guess number x")).status).toBe(401);
  });
});

describe("database-backed rate limits", () => {
  function limitedApp(db = openDb(":memory:"), hops = 0) {
    const app = new Hono();
    app.use(
      "*",
      rateLimit(db, "test", { max: 2, windowMs: 60_000, trustProxyHops: hops, now: () => 0 }),
    );
    app.get("/", (c) => c.text("ok"));
    return { app, db };
  }

  it("persist across app restarts that share the database", async () => {
    const { app, db } = limitedApp();
    expect((await app.request("/")).status).toBe(200);
    expect((await app.request("/")).status).toBe(200);
    const restarted = limitedApp(db).app;
    const r = await restarted.request("/");
    expect(r.status).toBe(429);
    expect(r.headers.get("retry-after")).toBe("60");
  });

  it("ignore X-Forwarded-For unless proxies are trusted, then use the proxy's entry", async () => {
    const spoof = (xff: string) => ({ headers: { "x-forwarded-for": xff } });
    // 0 hops: spoofed headers don't buy a fresh limit.
    const { app } = limitedApp();
    await app.request("/", spoof("1.1.1.1"));
    await app.request("/", spoof("2.2.2.2"));
    expect((await app.request("/", spoof("3.3.3.3"))).status).toBe(429);

    // 1 hop: the rightmost entry (added by our proxy) is the client; a forged
    // leftmost entry is ignored.
    const proxied = limitedApp(openDb(":memory:"), 1).app;
    await proxied.request("/", spoof("6.6.6.6, 9.9.9.9"));
    await proxied.request("/", spoof("7.7.7.7, 9.9.9.9"));
    expect((await proxied.request("/", spoof("8.8.8.8, 9.9.9.9"))).status).toBe(429);
    expect((await proxied.request("/", spoof("9.9.9.8"))).status).toBe(200);
  });

  it("with 2 trusted hops (e.g. Fly.io), visitors get their own limits, not the app's IP", async () => {
    const hops = 2;
    // Fly: "<visitor>, <this app's own IP>"; a visitor may prepend forged entries.
    const APP_IP = "66.241.124.236";
    const fly = (visitor: string, forged?: string) => ({
      headers: { "x-forwarded-for": [forged, visitor, APP_IP].filter(Boolean).join(", ") },
    });
    const { app } = limitedApp(openDb(":memory:"), hops);
    await app.request("/", fly("203.0.113.7"));
    await app.request("/", fly("203.0.113.7", "1.2.3.4"));
    expect((await app.request("/", fly("203.0.113.7", "5.6.7.8"))).status).toBe(429);
    // A different visitor behind the same app IP has a separate limit.
    expect((await app.request("/", fly("198.51.100.9"))).status).toBe(200);

    const ip = new Hono();
    ip.get("/", (c) => c.text(clientIp(c, hops)));
    expect(await (await ip.request("/", fly("203.0.113.7", "forged"))).text()).toBe("203.0.113.7");
  });

  it("prefers a configured client-IP header (e.g. Railway's X-Real-IP) over X-Forwarded-For", async () => {
    const app = new Hono();
    app.get("/", (c) => c.text(clientIp(c, 0, "x-real-ip")));
    const headers = { "x-real-ip": "203.0.113.7", "x-forwarded-for": "forged" };
    expect(await (await app.request("/", { headers })).text()).toBe("203.0.113.7");
    // Falls back to the socket address when the header is missing.
    expect(await (await app.request("/")).text()).toBe("unknown");

    const db = openDb(":memory:");
    const limited = new Hono();
    limited.use(
      "*",
      rateLimit(db, "t", {
        max: 1,
        windowMs: 60_000,
        trustProxyHops: 0,
        clientIpHeader: "x-real-ip",
        now: () => 0,
      }),
    );
    limited.get("/", (c) => c.text("ok"));
    const from = (ip: string) => ({ headers: { "x-real-ip": ip } });
    expect((await limited.request("/", from("198.51.100.1"))).status).toBe(200);
    expect((await limited.request("/", from("198.51.100.1"))).status).toBe(429);
    expect((await limited.request("/", from("198.51.100.2"))).status).toBe(200);
  });

  it("clientIp picks the entry the trusted hops point at", async () => {
    const app = new Hono();
    app.get("/:hops", (c) => c.text(clientIp(c, Number(c.req.param("hops")))));
    const headers = { "x-forwarded-for": "forged, 10.0.0.1, 10.0.0.2" };
    expect(await (await app.request("/1", { headers })).text()).toBe("10.0.0.2");
    expect(await (await app.request("/2", { headers })).text()).toBe("10.0.0.1");
    expect(await (await app.request("/0", { headers })).text()).toBe("unknown");
  });

  it("limit sign-ups to 5 per IP per hour", async () => {
    const t = makeTestApp();
    for (let i = 0; i < 5; i++) {
      t.clearCookies();
      expect((await t.signUp(`u${i}@example.com`, [])).status).toBe(201);
    }
    t.clearCookies();
    expect((await t.signUp("u6@example.com", [])).status).toBe(429);
  });
});

describe("bot checks on public forms", () => {
  const passing: BotCheck = {
    verify: (token, action) => Promise.resolve(token === `ok-${action}`),
  };
  const register = (t: T, extra: Record<string, string> = {}) =>
    t.request("POST", "/api/auth/register", {
      acceptTerms: true,
      email: EMAIL,
      password: PASSWORD,
      displayName: "Ada",
      ...extra,
    });

  it("reject sign-ups that fill the hidden honeypot field", async () => {
    const t = makeTestApp();
    const r = await register(t, { website: "http://spam.example" });
    expect(r.status).toBe(400);
    expect(t.db.prepare("SELECT COUNT(*) AS n FROM users").get()).toEqual({ n: 0 });
  });

  it("require a valid Turnstile token for this action when configured", async () => {
    const t = makeTestApp({
      botCheck: passing,
      config: { ...testConfig, turnstileSiteKey: "site-key" },
    });
    expect((await t.request("GET", "/api/config")).body).toEqual({
      turnstileSiteKey: "site-key",
      contactEmail: null,
    });
    expect((await register(t)).status).toBe(400);
    expect((await register(t, { captchaToken: "ok-forgot" })).status).toBe(400);
    expect((await register(t, { captchaToken: "ok-register" })).status).toBe(201);
  });

  it("protect forgot-password too, and give honeypot hits the normal answer without sending", async () => {
    const t = makeTestApp({ botCheck: passing });
    expect((await register(t, { captchaToken: "ok-register" })).status).toBe(201);
    const sent = t.mailer.sent.length;
    const forgot = (extra: Record<string, string>) =>
      t.request("POST", "/api/auth/password/forgot", { email: EMAIL, ...extra });
    expect((await forgot({})).status).toBe(400);
    expect((await forgot({ captchaToken: "ok-forgot", website: "x" })).status).toBe(202);
    expect(t.mailer.sent.length).toBe(sent);
    // The same request without the honeypot does send, so the check above is meaningful.
    expect((await forgot({ captchaToken: "ok-forgot" })).status).toBe(202);
    expect(t.mailer.sent.length).toBe(sent + 1);
  });

  it("are off when Turnstile isn't configured", async () => {
    const t = makeTestApp();
    expect((await t.request("GET", "/api/config")).body).toEqual({
      turnstileSiteKey: null,
      contactEmail: null,
    });
    expect((await register(t)).status).toBe(201);
  });
});

describe("TurnstileVerifier", () => {
  function fakeFetch(body: object, ok = true) {
    const calls: { url: string; body: string }[] = [];
    const fn = (async (url: string, init: RequestInit) => {
      calls.push({ url, body: String(init.body) });
      return new Response(JSON.stringify(body), { status: ok ? 200 : 500 });
    }) as unknown as typeof fetch;
    return { fn, calls };
  }

  it("accepts only successful tokens for the right action and hostname, without sending the IP", async () => {
    const good = fakeFetch({ success: true, action: "register", hostname: "cleartube.app" });
    const v = new TurnstileVerifier("secret", "cleartube.app", good.fn);
    expect(await v.verify("tok", "register")).toBe(true);
    expect(good.calls[0]!.body).toBe("secret=secret&response=tok");
    expect(await v.verify("tok", "forgot")).toBe(false);
    expect(await v.verify(undefined, "register")).toBe(false);

    const otherSite = fakeFetch({ success: true, action: "register", hostname: "evil.example" });
    expect(
      await new TurnstileVerifier("s", "cleartube.app", otherSite.fn).verify("t", "register"),
    ).toBe(false);
  });

  it("fails closed when Cloudflare can't be reached", async () => {
    const down = (async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;
    expect(await new TurnstileVerifier("s", "h", down).verify("t", "register")).toBe(false);
    expect(
      await new TurnstileVerifier("s", "h", fakeFetch({}, false).fn).verify("t", "register"),
    ).toBe(false);
  });
});

describe("security headers", () => {
  it("set a permissions policy, COOP and a CSP allowing only the needed third parties", async () => {
    const res = await makeTestApp().app.request("/api/health");
    expect(res.headers.get("permissions-policy")).toContain("camera=()");
    expect(res.headers.get("cross-origin-opener-policy")).toBe("same-origin");
    const csp = res.headers.get("content-security-policy")!;
    expect(csp).toContain(
      "frame-src https://www.youtube-nocookie.com https://challenges.cloudflare.com",
    );
    expect(csp).toContain("form-action 'self'");
    // No HSTS over plain http in development.
    expect(res.headers.get("strict-transport-security")).toBeNull();
  });

  it("send HSTS in production", async () => {
    const res = await makeTestApp({ config: { ...testConfig, isProduction: true } }).app.request(
      "/api/health",
    );
    expect(res.headers.get("strict-transport-security")).toBe(
      "max-age=63072000; includeSubDomains",
    );
  });
});

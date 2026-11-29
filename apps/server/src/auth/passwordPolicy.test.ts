import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { checkPassword, HibpChecker, type PwnedChecker } from "./passwordPolicy";

const ctx = { email: "ada.lovelace@example.com", displayName: "Ada Lovelace" };
const neverPwned: PwnedChecker = { count: () => Promise.resolve(0) };

describe("checkPassword (NIST SP 800-63B rev 4)", () => {
  it("accepts a long, uncommon passphrase", async () => {
    expect(await checkPassword("violet kettle orbit drum", ctx, { pwned: neverPwned })).toBeNull();
  });

  it("requires at least 15 characters but no character mix", async () => {
    expect(await checkPassword("Sh0rt!Pass#12", ctx)).toMatch(/at least 15/);
    expect(await checkPassword("all lowercase words", ctx)).toBeNull();
  });

  it("rejects the person's email name, display name and the service name", async () => {
    expect(await checkPassword("lovelace is my favourite", ctx)).toMatch(/name, email/);
    expect(await checkPassword("my-ada.lovelace-secret", ctx)).toMatch(/name, email/);
    expect(await checkPassword("ClearTube rocks forever", ctx)).toMatch(/ClearTube/);
  });

  it("rejects repetitive passwords", async () => {
    expect(await checkPassword("aaaaaaaaaaaaaaaaaaaa", ctx)).toMatch(/repetitive/);
    expect(await checkPassword("abababababababab", ctx)).toMatch(/repetitive/);
  });

  it("rejects common long passwords from the built-in list, case-insensitively", async () => {
    expect(await checkPassword("CorrectHorseBatteryStaple", ctx)).toMatch(/too common/);
  });

  it("rejects passwords seen in breaches, and fails open if the service is down", async () => {
    const breached: PwnedChecker = { count: () => Promise.resolve(12) };
    const down: PwnedChecker = { count: () => Promise.resolve(null) };
    expect(await checkPassword("violet kettle orbit drum", ctx, { pwned: breached })).toMatch(
      /data breach/,
    );
    expect(await checkPassword("violet kettle orbit drum", ctx, { pwned: down })).toBeNull();
  });
});

describe("HibpChecker", () => {
  it("sends only the 5-character hash prefix, with padding, and finds the suffix", async () => {
    const password = "violet kettle orbit drum";
    const hash = createHash("sha1").update(password).digest("hex").toUpperCase();
    let requested = "";
    let headers: Record<string, string> = {};
    const fakeFetch = (async (url: string, init: RequestInit) => {
      requested = url;
      headers = init.headers as Record<string, string>;
      return new Response(`0000000000000000000000000000000000A:3\r\n${hash.slice(5)}:42\r\n`);
    }) as unknown as typeof fetch;

    expect(await new HibpChecker(fakeFetch).count(password)).toBe(42);
    expect(requested).toBe(`https://api.pwnedpasswords.com/range/${hash.slice(0, 5)}`);
    expect(requested).not.toContain(hash.slice(5));
    expect(requested).not.toContain("violet");
    expect(headers["Add-Padding"]).toBe("true");
  });

  it("returns 0 when absent and null when the service fails", async () => {
    const empty = (async () => new Response("ABC:1\n")) as unknown as typeof fetch;
    const broken = (async () => {
      throw new Error("network down");
    }) as unknown as typeof fetch;
    const error = (async () => new Response("", { status: 503 })) as unknown as typeof fetch;
    expect(await new HibpChecker(empty).count("violet kettle orbit drum")).toBe(0);
    expect(await new HibpChecker(broken).count("x".repeat(15))).toBeNull();
    expect(await new HibpChecker(error).count("x".repeat(15))).toBeNull();
  });
});

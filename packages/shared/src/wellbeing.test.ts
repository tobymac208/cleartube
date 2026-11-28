import { describe, expect, it } from "vitest";
import { assessVideo } from "./filter";
import { addDays, inQuietHours, localMinutes } from "./limits";
import { blockedWordsSchema, quietHoursSchema, settingsSchema } from "./schemas";

describe("inQuietHours", () => {
  const overnight = { start: "22:00", end: "07:00" };

  it("handles windows that wrap past midnight, start inclusive and end exclusive", () => {
    const at = (iso: string) => inQuietHours(new Date(iso), "UTC", overnight);
    expect(at("2026-06-01T21:59:00Z")).toBe(false);
    expect(at("2026-06-01T22:00:00Z")).toBe(true);
    expect(at("2026-06-02T03:00:00Z")).toBe(true);
    expect(at("2026-06-02T06:59:00Z")).toBe(true);
    expect(at("2026-06-02T07:00:00Z")).toBe(false);
  });

  it("handles same-day windows", () => {
    const lunch = { start: "12:00", end: "13:30" };
    expect(inQuietHours(new Date("2026-06-01T12:45:00Z"), "UTC", lunch)).toBe(true);
    expect(inQuietHours(new Date("2026-06-01T13:30:00Z"), "UTC", lunch)).toBe(false);
  });

  it("uses the person's local time", () => {
    // 05:30 UTC is 22:30 the previous evening in Los Angeles (PDT, UTC-7).
    const at = new Date("2026-06-02T05:30:00Z");
    expect(inQuietHours(at, "America/Los_Angeles", overnight)).toBe(true);
    expect(inQuietHours(at, "Europe/Berlin", overnight)).toBe(false); // 07:30
  });

  it("is off when not set", () => {
    expect(inQuietHours(new Date(), "UTC", null)).toBe(false);
  });

  it("reads local minutes across DST", () => {
    // Berlin switches to CEST (UTC+2) on 2026-03-29.
    expect(localMinutes(new Date("2026-03-28T12:00:00Z"), "Europe/Berlin")).toBe(13 * 60);
    expect(localMinutes(new Date("2026-03-30T12:00:00Z"), "Europe/Berlin")).toBe(14 * 60);
  });
});

describe("addDays", () => {
  it("crosses month and year boundaries", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });
});

describe("custom blocked words", () => {
  it("block matching videos on word boundaries", () => {
    const customTerms = ["crypto", "mukbang"];
    expect(assessVideo({ title: "Crypto in 60 seconds", customTerms })).toMatchObject({
      allowed: false,
      reasons: ["custom"],
      matches: ["crypto"],
    });
    expect(assessVideo({ title: "Cryptography basics", customTerms }).allowed).toBe(true);
    expect(assessVideo({ title: "Knife skills", customTerms: [] }).allowed).toBe(true);
  });

  it("are normalised and capped", () => {
    expect(blockedWordsSchema.parse([" Crypto ", "crypto", "NFT"])).toEqual(["crypto", "nft"]);
    expect(blockedWordsSchema.safeParse(["x"]).success).toBe(false);
    expect(
      blockedWordsSchema.safeParse(Array.from({ length: 51 }, (_, i) => `w${i}`)).success,
    ).toBe(false);
  });
});

describe("wellbeing settings", () => {
  it("validate quiet hours and break interval", () => {
    expect(quietHoursSchema.safeParse({ start: "22:00", end: "07:00" }).success).toBe(true);
    expect(quietHoursSchema.safeParse({ start: "22:00", end: "22:00" }).success).toBe(false);
    expect(quietHoursSchema.safeParse({ start: "25:00", end: "07:00" }).success).toBe(false);
    expect(settingsSchema.safeParse({ quietHours: null }).success).toBe(true);
    expect(settingsSchema.safeParse({ breakEvery: 15 }).success).toBe(true);
    expect(settingsSchema.safeParse({ breakEvery: 7 }).success).toBe(false);
  });
});

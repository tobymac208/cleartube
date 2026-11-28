import { describe, expect, it } from "vitest";
import { dayKey, isValidTimeZone } from "./limits";

describe("dayKey", () => {
  it("uses the person's local calendar day", () => {
    const at = new Date("2026-03-10T03:30:00Z");
    expect(dayKey(at, "UTC")).toBe("2026-03-10");
    expect(dayKey(at, "America/Los_Angeles")).toBe("2026-03-09");
    expect(dayKey(at, "Asia/Tokyo")).toBe("2026-03-10");
  });
});

describe("isValidTimeZone", () => {
  it("accepts IANA zones and rejects junk", () => {
    expect(isValidTimeZone("Europe/Berlin")).toBe(true);
    expect(isValidTimeZone("Mars/Olympus_Mons")).toBe(false);
  });
});

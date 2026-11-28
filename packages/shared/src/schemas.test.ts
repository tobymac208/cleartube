import { describe, expect, it } from "vitest";
import { interestsSchema, registerSchema, settingsSchema } from "./schemas";

describe("registerSchema", () => {
  it("normalises email and requires a 10+ char password", () => {
    const ok = registerSchema.parse({
      email: "  Ada@Example.com ",
      password: "correct horse",
      displayName: " Ada ",
    });
    expect(ok.email).toBe("ada@example.com");
    expect(ok.displayName).toBe("Ada");
    expect(
      registerSchema.safeParse({ email: "a@b.co", password: "short", displayName: "A" }).success,
    ).toBe(false);
  });
});

describe("interestsSchema", () => {
  it("dedupes and rejects unknown topics", () => {
    expect(interestsSchema.parse({ topics: ["coding", "coding", "cars"] }).topics).toEqual([
      "coding",
      "cars",
    ]);
    expect(interestsSchema.safeParse({ topics: ["celebrity-gossip"] }).success).toBe(false);
    expect(interestsSchema.safeParse({ topics: [] }).success).toBe(false);
  });
});

describe("settingsSchema", () => {
  it("keeps the daily limit between 50 and 100", () => {
    expect(settingsSchema.safeParse({ dailyLimit: 75 }).success).toBe(true);
    expect(settingsSchema.safeParse({ dailyLimit: 49 }).success).toBe(false);
    expect(settingsSchema.safeParse({ dailyLimit: 101 }).success).toBe(false);
  });
});

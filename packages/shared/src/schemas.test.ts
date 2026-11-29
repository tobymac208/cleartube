import { describe, expect, it } from "vitest";
import { interestsSchema, passwordContextProblem, registerSchema, settingsSchema } from "./schemas";

describe("registerSchema", () => {
  it("normalises email and requires a 15+ char password", () => {
    const ok = registerSchema.parse({
      email: "  Ada@Example.com ",
      password: "correct horse kite",
      displayName: " Ada ",
      acceptTerms: true,
    });
    expect(ok.email).toBe("ada@example.com");
    expect(ok.displayName).toBe("Ada");
    expect(
      registerSchema.safeParse({ email: "a@b.co", password: "short", displayName: "A" }).success,
    ).toBe(false);
    expect(
      registerSchema.safeParse({
        email: "a@b.co",
        password: "correct horse kite",
        displayName: "A",
        acceptTerms: false,
      }).success,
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

describe("passwordContextProblem", () => {
  const ctx = { email: "grace.hopper@example.com", displayName: "Grace Hopper" };
  it("flags email and name parts, the service name, and repetition", () => {
    expect(passwordContextProblem("hopper loves cobol code", ctx)).toMatch(/name, email/);
    expect(passwordContextProblem("my melwroll password!", ctx)).toMatch(/Melwroll/);
    expect(passwordContextProblem("my cleartube password!", ctx)).toMatch(/ClearTube/);
    expect(passwordContextProblem("zzzzzzzzzzzzzzzzzz", ctx)).toMatch(/repetitive/);
    // Enough distinct characters, but one dominates.
    expect(passwordContextProblem("a".repeat(190) + "bcd", ctx)).toMatch(/repetitive/);
    expect(passwordContextProblem("violet kettle orbit drum", ctx)).toBeNull();
    expect(passwordContextProblem("mississippi river delta", ctx)).toBeNull();
  });
  it("ignores short name fragments so ordinary words aren't blocked", () => {
    // "ada" (3 letters) shouldn't block "canada".
    expect(
      passwordContextProblem("canada geese migrate south", {
        email: "ada@x.io",
        displayName: "Ada",
      }),
    ).toBeNull();
  });
});

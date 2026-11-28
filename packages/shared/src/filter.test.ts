import { describe, expect, it } from "vitest";
import { assessVideo, isShouty } from "./filter";

describe("assessVideo", () => {
  it("allows ordinary educational content", () => {
    const r = assessVideo({
      title: "How a 4-stroke engine works in 60 seconds",
      description: "Intake, compression, power, exhaust.",
      tags: ["cars", "engineering"],
      categoryId: "2",
    });
    expect(r).toEqual({ allowed: true, reasons: [], matches: [] });
  });

  it("blocks the News & Politics category regardless of text", () => {
    const r = assessVideo({ title: "A calm explainer", categoryId: "25" });
    expect(r.allowed).toBe(false);
    expect(r.reasons).toContain("category");
  });

  it("blocks political content found in the title, tags or description", () => {
    expect(assessVideo({ title: "What the election means for you" }).reasons).toContain("politics");
    expect(assessVideo({ title: "Cool clip", tags: ["Republicans"] }).reasons).toContain(
      "politics",
    );
    expect(
      assessVideo({ title: "Cool clip", description: "My take on left-wing policy" }).reasons,
    ).toContain("politics");
  });

  it("blocks distressing news", () => {
    const r = assessVideo({ title: "BREAKING NEWS: death toll rises" });
    expect(r.allowed).toBe(false);
    expect(r.reasons).toContain("distressing");
    expect(r.matches).toEqual(expect.arrayContaining(["breaking news", "death toll"]));
  });

  it("only checks outrage terms in the title and tags", () => {
    expect(assessVideo({ title: "Influencer drama explained" }).reasons).toContain("outrage");
    expect(
      assessVideo({ title: "Long exposure basics", description: "The sensor is exposed for 2s" })
        .allowed,
    ).toBe(true);
  });

  it("matches whole words only", () => {
    // "war" must not match inside "software" or "reward"; "gop" not inside "gopher".
    expect(assessVideo({ title: "Software rewards and gophers" }).allowed).toBe(true);
    expect(assessVideo({ title: "Cooking beef stew" }).allowed).toBe(true);
  });

  it("blocks clickbait phrasing and all-caps titles", () => {
    expect(assessVideo({ title: "You won't believe this trick" }).reasons).toContain("clickbait");
    expect(assessVideo({ title: "Wait for it… 😱" }).reasons).toContain("clickbait");
    expect(assessVideo({ title: "THIS CHANGES EVERYTHING FOREVER" }).reasons).toContain(
      "clickbait",
    );
  });
});

describe("isShouty", () => {
  it("ignores short titles and acronyms", () => {
    expect(isShouty("CSS vs SVG")).toBe(false);
    expect(isShouty("Using the NASA API with TypeScript")).toBe(false);
  });
  it("flags mostly-uppercase titles", () => {
    expect(isShouty("THE BEST WORKOUT EVER MADE")).toBe(true);
  });
});

import { getTopic } from "@cleartube/shared";
import { describe, expect, it } from "vitest";
import { parseIsoDuration, YouTubeProvider } from "./youtube";

describe("parseIsoDuration", () => {
  it.each([
    ["PT45S", 45],
    ["PT1M5S", 65],
    ["PT2M", 120],
    ["PT1H", 3600],
    ["P0D", 0],
    ["garbage", null],
  ])("%s → %s", (iso, expected) => expect(parseIsoDuration(iso)).toBe(expected));
});

describe("YouTubeProvider", () => {
  it("searches for shorts, then drops long, private and non-embeddable videos", async () => {
    const urls: URL[] = [];
    const fakeFetch = (async (input: URL) => {
      urls.push(input);
      const body = input.pathname.endsWith("/search")
        ? {
            items: [
              { id: { videoId: "a" } },
              { id: { videoId: "b" } },
              { id: { videoId: "c" } },
              { id: { videoId: "d" } },
            ],
          }
        : {
            items: [
              video("a", "PT50S"),
              video("b", "PT10M"),
              { ...video("c", "PT30S"), status: { embeddable: false, privacyStatus: "public" } },
              { ...video("d", "PT30S"), status: { embeddable: true, privacyStatus: "unlisted" } },
            ],
          };
      return new Response(JSON.stringify(body), { status: 200 });
    }) as typeof fetch;

    const provider = new YouTubeProvider("KEY", fakeFetch);
    const result = await provider.search(getTopic("coding")!, 1);

    expect(result.map((v) => v.id)).toEqual(["a"]);
    expect(result[0]).toMatchObject({ durationSeconds: 50, categoryId: "28", demo: false });
    const search = urls[0]!;
    expect(search.searchParams.get("safeSearch")).toBe("strict");
    expect(search.searchParams.get("videoDuration")).toBe("short");
    expect(search.searchParams.get("q")).toBe("coding tutorial #shorts");
    expect(urls[1]!.searchParams.get("id")).toBe("a,b,c,d");
  });

  it("throws on API errors so the catalog can fall back to cached content", async () => {
    const fakeFetch = (async () =>
      new Response("quota", { status: 403 })) as unknown as typeof fetch;
    await expect(
      new YouTubeProvider("KEY", fakeFetch).search(getTopic("cars")!, 0),
    ).rejects.toThrow(/403/);
  });
});

function video(id: string, duration: string) {
  return {
    id,
    snippet: { title: `Title ${id}`, categoryId: "28", channelTitle: "Chan", thumbnails: {} },
    contentDetails: { duration },
    status: { embeddable: true, privacyStatus: "public" },
  };
}

describe("YouTubeProvider details", () => {
  it("skips Made for Kids videos and doesn't request statistics", async () => {
    const parts: (string | null)[] = [];
    const fakeFetch = (async (input: URL) => {
      const body = input.pathname.endsWith("/search")
        ? { items: [{ id: { videoId: "a" } }, { id: { videoId: "kids" } }] }
        : {
            items: [
              {
                ...video("a", "PT30S"),
                snippet: { ...video("a", "PT30S").snippet, channelId: "UC123" },
              },
              {
                ...video("kids", "PT30S"),
                status: { embeddable: true, privacyStatus: "public", madeForKids: true },
              },
            ],
          };
      if (!input.pathname.endsWith("/search")) parts.push(input.searchParams.get("part"));
      return new Response(JSON.stringify(body), { status: 200 });
    }) as typeof fetch;

    const result = await new YouTubeProvider("KEY", fakeFetch).search(getTopic("coding")!, 0);
    expect(result.map((v) => v.id)).toEqual(["a"]);
    expect(result[0]).toMatchObject({ channelId: "UC123" });
    expect(parts).toEqual(["snippet,contentDetails,status"]);
  });

  it("looks up known videos for 1 unit, at most 50 at a time", async () => {
    const units: number[] = [];
    const urls: URL[] = [];
    const fakeFetch = (async (input: URL) => {
      urls.push(input);
      return new Response(JSON.stringify({ items: [video("a", "PT30S")] }), { status: 200 });
    }) as typeof fetch;
    const provider = new YouTubeProvider("KEY", fakeFetch, (u) => units.push(u));

    expect((await provider.lookup(["a", "deleted"])).map((v) => v.id)).toEqual(["a"]);
    expect(urls[0]!.pathname).toMatch(/\/videos$/);
    expect(urls[0]!.searchParams.get("id")).toBe("a,deleted");
    expect(units).toEqual([1]);
    await expect(provider.lookup(Array.from({ length: 51 }, (_, i) => `v${i}`))).rejects.toThrow();
  });
});

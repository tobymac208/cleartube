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

describe("YouTubeProvider statistics", () => {
  it("reads channel ids and counts, treating hidden likes as unknown", async () => {
    const fakeFetch = (async (input: URL) => {
      const body = input.pathname.endsWith("/search")
        ? { items: [{ id: { videoId: "a" } }, { id: { videoId: "b" } }] }
        : {
            items: [
              {
                ...video("a", "PT30S"),
                snippet: { ...video("a", "PT30S").snippet, channelId: "UC123" },
                statistics: { viewCount: "12000", likeCount: "900" },
              },
              { ...video("b", "PT30S"), statistics: { viewCount: "50" } },
            ],
          };
      if (!input.pathname.endsWith("/search")) {
        expect(input.searchParams.get("part")).toContain("statistics");
      }
      return new Response(JSON.stringify(body), { status: 200 });
    }) as typeof fetch;

    const [a, b] = await new YouTubeProvider("KEY", fakeFetch).search(getTopic("coding")!, 0);
    expect(a).toMatchObject({ channelId: "UC123", viewCount: 12000, likeCount: 900 });
    expect(b).toMatchObject({ viewCount: 50, likeCount: null });
  });
});

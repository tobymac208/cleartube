import type { Topic } from "@cleartube/shared";
import type { RawVideo, VideoProvider } from "./types";

const API = "https://www.googleapis.com/youtube/v3";
/** YouTube Shorts can be up to 3 minutes long. */
export const MAX_SHORT_SECONDS = 180;

/** Parse an ISO 8601 duration such as PT1M5S. Returns null if unparseable. */
export function parseIsoDuration(iso: string): number | null {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(iso);
  if (!m) return null;
  const [, d = "0", h = "0", min = "0", s = "0"] = m;
  return Number(d) * 86400 + Number(h) * 3600 + Number(min) * 60 + Number(s);
}

interface SearchResponse {
  items?: { id?: { videoId?: string } }[];
}

interface VideosResponse {
  items?: {
    id: string;
    snippet?: {
      title?: string;
      description?: string;
      tags?: string[];
      categoryId?: string;
      channelTitle?: string;
      channelId?: string;
      publishedAt?: string;
      defaultAudioLanguage?: string;
      thumbnails?: Record<string, { url: string } | undefined>;
    };
    contentDetails?: { duration?: string };
    status?: { embeddable?: boolean; privacyStatus?: string; madeForKids?: boolean };
  }[];
}

/**
 * Finds Shorts with the YouTube Data API v3. A search costs 100 quota units and a
 * videos lookup 1, against a default budget of 10,000/day, so results are cached
 * per topic by the Catalog rather than fetched per person.
 */
export class YouTubeProvider implements VideoProvider {
  readonly name = "youtube";
  /** search.list (100) + one videos.list (1). */
  readonly costPerSearch = 101;
  /** One videos.list call, however many parts and ids (up to 50). */
  readonly costPerLookup = 1;

  constructor(
    private readonly apiKey: string,
    private readonly fetchFn: typeof fetch = fetch,
    /** Called with the quota units each request costs. */
    private readonly onUnits: (units: number) => void = () => {},
  ) {}

  private async get<T>(path: string, params: Record<string, string>): Promise<T> {
    const url = new URL(`${API}/${path}`);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    url.searchParams.set("key", this.apiKey);
    // Quota is charged per request, whether or not it succeeds.
    this.onUnits(path === "search" ? 100 : 1);
    const res = await this.fetchFn(url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) {
      throw new Error(`YouTube ${path} failed: ${res.status} ${await res.text().catch(() => "")}`);
    }
    return (await res.json()) as T;
  }

  async search(topic: Topic, attempt: number): Promise<RawVideo[]> {
    const query = topic.queries[attempt % topic.queries.length]!;
    const search = await this.get<SearchResponse>("search", {
      part: "snippet",
      type: "video",
      videoDuration: "short",
      videoEmbeddable: "true",
      safeSearch: "strict",
      relevanceLanguage: "en",
      maxResults: "50",
      q: `${query} #shorts`,
    });
    const ids = (search.items ?? []).flatMap((i) => (i.id?.videoId ? [i.id.videoId] : []));
    if (ids.length === 0) return [];

    // search.list doesn't return category, tags, full description or duration.
    return this.details(ids);
  }

  async lookup(ids: readonly string[]): Promise<RawVideo[]> {
    if (ids.length === 0) return [];
    if (ids.length > 50) throw new Error("lookup takes at most 50 ids");
    return this.details(ids);
  }

  /**
   * videos.list for up to 50 ids. View and like counts aren't requested: the
   * app doesn't use them (YouTube's policies forbid deriving metrics from them).
   */
  private async details(ids: readonly string[]): Promise<RawVideo[]> {
    const details = await this.get<VideosResponse>("videos", {
      part: "snippet,contentDetails,status",
      id: ids.join(","),
    });
    return (details.items ?? []).flatMap((v): RawVideo[] => {
      const s = v.snippet;
      if (!s?.title || v.status?.embeddable === false || v.status?.privacyStatus !== "public") {
        return [];
      }
      // Made for Kids videos need tracking turned off in the player and
      // COPPA-compliant handling; ClearTube is for adults, so it skips them.
      if (v.status.madeForKids === true) return [];
      const durationSeconds = v.contentDetails?.duration
        ? parseIsoDuration(v.contentDetails.duration)
        : null;
      if (durationSeconds !== null && durationSeconds > MAX_SHORT_SECONDS) return [];
      const thumb =
        s.thumbnails?.high?.url ?? s.thumbnails?.medium?.url ?? s.thumbnails?.default?.url;
      return [
        {
          id: v.id,
          title: s.title,
          description: s.description ?? "",
          tags: s.tags ?? [],
          categoryId: s.categoryId,
          channelTitle: s.channelTitle ?? "",
          channelId: s.channelId,
          thumbnailUrl: thumb ?? `https://i.ytimg.com/vi/${v.id}/hqdefault.jpg`,
          durationSeconds,
          publishedAt: s.publishedAt ?? null,
          demo: false,
        },
      ];
    });
  }
}

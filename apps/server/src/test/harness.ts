import type { Topic } from "@cleartube/shared";
import { createApp, type AppDeps } from "../app";
import type { Config } from "../config";
import type { RawVideo, VideoProvider } from "../content/types";
import { openDb } from "../db";
import { MemoryMailer } from "../mail/mailer";
import { silentLogger } from "../logger";

export const testConfig: Config = {
  port: 0,
  databasePath: ":memory:",
  appOrigin: "http://localhost:5173",
  rpId: "localhost",
  youtubeApiKey: undefined,
  contentCacheHours: 12,
  youtubeDailyQuota: 10_000,
  refreshIntervalMinutes: 0,
  adminEmails: ["admin@example.com"],
  logLevel: undefined,
  breachedPasswordCheck: false,
  smtpUrl: undefined,
  mailFrom: "ClearTube <test@example.com>",
  isProduction: false,
  release: "test",
  trustProxyHops: 0,
  clientIpHeader: undefined,
  turnstileSiteKey: undefined,
  turnstileSecretKey: undefined,
  webDistPath: undefined,
  errorTrackingDsn: undefined,
  contactEmail: undefined,
};

export function rawVideo(id: string, overrides: Partial<RawVideo> = {}): RawVideo {
  return {
    id,
    title: `Video ${id}`,
    description: "",
    tags: [],
    categoryId: "27",
    channelTitle: "Channel",
    thumbnailUrl: "",
    durationSeconds: 40,
    publishedAt: null,
    demo: false,
    ...overrides,
  };
}

/** A provider returning `perTopic` fresh videos per call, with optional extra (bad) videos. */
export class FakeProvider implements VideoProvider {
  readonly name = "fake";
  calls: string[] = [];
  extra: RawVideo[] = [];
  fail = false;

  constructor(private readonly perTopic = 20) {}

  search(topic: Topic, attempt: number): Promise<RawVideo[]> {
    this.calls.push(topic.id);
    if (this.fail) return Promise.reject(new Error("quota exceeded"));
    const vids = Array.from({ length: this.perTopic }, (_, i) =>
      rawVideo(`${topic.id}-${attempt}-${i}`),
    );
    return Promise.resolve([...vids, ...this.extra]);
  }
}

export function makeTestApp(overrides: Partial<AppDeps> = {}) {
  let clock = new Date("2026-06-01T12:00:00Z");
  const db = openDb(":memory:");
  const provider = (overrides.provider as FakeProvider | undefined) ?? new FakeProvider();
  const mailer = new MemoryMailer();
  const app = createApp({
    db,
    config: testConfig,
    provider,
    mailer,
    now: () => clock,
    rng: () => 0.5,
    passwordParams: { N: 1024, r: 8, p: 1 },
    logger: silentLogger,
    ...overrides,
  });

  /** Minimal cookie jar so tests read like a browser session. */
  let cookie = "";
  async function request(
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ) {
    const res = await app.request(path, {
      method,
      headers: {
        origin: testConfig.appOrigin, // browsers send Origin on same-origin POSTs
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
        ...(cookie ? { cookie } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.get("set-cookie");
    if (set) {
      const pair = set.split(";")[0]!;
      cookie = pair.endsWith("=") ? "" : pair;
    }
    const text = await res.text();
    return {
      status: res.status,
      body: text ? (JSON.parse(text) as any) : null,
      headers: res.headers,
    };
  }

  return {
    app,
    db,
    provider,
    mailer,
    request,
    setClock: (d: Date) => (clock = d),
    clearCookies: () => (cookie = ""),
    async signUp(email = "ada@example.com", topics = ["coding", "cars"]) {
      const r = await request("POST", "/api/auth/register", {
        acceptTerms: true,
        email,
        password: "correct horse battery",
        displayName: "Ada",
      });
      if (topics.length) await request("PUT", "/api/me/interests", { topics });
      return r;
    },
  };
}

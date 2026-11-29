import type { Topic } from "@cleartube/shared";
import type { RawVideo, VideoProvider } from "./types";

const ANGLES = [
  "explained in 60 seconds",
  "the one tip beginners miss",
  "a common mistake and how to fix it",
  "what's actually happening",
  "from first principles",
  "a quick visual guide",
  "how the pros do it",
  "the history behind it",
  "a two-minute practice drill",
  "myth vs. fact",
  "tools you actually need",
  "a tiny project to try today",
];

const CHANNELS = ["Lab", "Academy", "Workshop", "Notes"];

/**
 * Offline content used when no YouTube API key is configured, so the app is fully
 * usable in development and tests. Videos are flagged `demo` and the UI renders a
 * placeholder instead of an embed.
 */
export class DemoProvider implements VideoProvider {
  readonly name = "demo";

  search(topic: Topic, attempt: number): Promise<RawVideo[]> {
    const query = topic.queries[attempt % topic.queries.length]!;
    const videos = ANGLES.map((angle, i) => ({
      id: `demo-${topic.id}-${attempt}-${i}`,
      title: `${capitalise(query)}: ${angle}`,
      description: `Demo content for ${topic.label}.`,
      tags: [topic.id],
      categoryId: "27",
      // Several channels per topic, so channel feedback can be tried out offline.
      channelTitle: `${topic.label} ${CHANNELS[i % CHANNELS.length]!}`,
      thumbnailUrl: "",
      durationSeconds: 30 + ((i * 7) % 30),
      publishedAt: null,
      demo: true,
    }));
    return Promise.resolve(videos);
  }
}

function capitalise(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

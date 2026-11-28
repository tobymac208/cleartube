import type { Topic } from "@cleartube/shared";

/** A candidate video as returned by a provider, before the wellbeing filter. */
export interface RawVideo {
  id: string;
  title: string;
  description: string;
  tags: string[];
  categoryId: string | undefined;
  channelTitle: string;
  thumbnailUrl: string;
  durationSeconds: number | null;
  publishedAt: string | null;
  demo: boolean;
}

export interface VideoProvider {
  readonly name: string;
  /** Quota units one search costs, for providers with a quota. */
  readonly costPerSearch?: number;
  /** Find short-form videos for a topic. `attempt` rotates through the topic's queries. */
  search(topic: Topic, attempt: number): Promise<RawVideo[]>;
}

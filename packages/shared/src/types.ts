import type { TopicId } from "./topics";

export interface User {
  id: number;
  email: string;
  emailVerified: boolean;
  /** A new address awaiting confirmation from its inbox, if an email change is in progress. */
  pendingEmail: string | null;
  displayName: string;
  timezone: string;
  /** The limit in force today. */
  dailyLimit: number;
  /** A raised limit only applies from the next day; this is that pending value, if any. */
  pendingDailyLimit: number | null;
  topics: TopicId[];
}

export interface Video {
  id: string;
  topicId: TopicId;
  title: string;
  channelTitle: string;
  thumbnailUrl: string;
  durationSeconds: number | null;
  publishedAt: string | null;
  /** True for built-in demo content shown when no YouTube API key is configured. */
  demo: boolean;
}

export interface DailyStatus {
  day: string;
  limit: number;
  viewedToday: number;
  remaining: number;
  limitReached: boolean;
}

export interface FeedResponse extends DailyStatus {
  items: Video[];
  /** True when there is nothing left that passes the filter, separate from hitting the limit. */
  exhausted: boolean;
}

export interface TodaySummary extends DailyStatus {
  byTopic: { topicId: TopicId; count: number }[];
  helpful: number;
}

export interface ApiError {
  error: string;
  details?: unknown;
}

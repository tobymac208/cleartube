import type { QuietHours } from "./limits";
import type { TopicId } from "./topics";

export interface User {
  id: number;
  email: string;
  emailVerified: boolean;
  /** Can use the admin pages (moderation, filter terms, quota). */
  isAdmin: boolean;
  /** A new address awaiting confirmation from its inbox, if an email change is in progress. */
  pendingEmail: string | null;
  displayName: string;
  timezone: string;
  /** The limit in force today. */
  dailyLimit: number;
  /** A raised limit only applies from the next day; this is that pending value, if any. */
  pendingDailyLimit: number | null;
  /** Local times when the feed is closed, or null when off. */
  quietHours: QuietHours | null;
  /** Suggest a break every this many reels; 0 means never. */
  breakEvery: number;
  /** The person's own extra filter words. */
  blockedWords: string[];
  topics: TopicId[];
  /** Has agreed to the current Terms and Privacy Policy (required to use the feed). */
  termsAccepted: boolean;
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
  /** True during the person's quiet hours: the feed is closed. */
  quiet: boolean;
}

export interface WeekSummary {
  /** The last 7 local days, oldest first, including today. */
  days: { day: string; count: number }[];
  total: number;
  activeDays: number;
  byTopic: { topicId: TopicId; count: number }[];
  helpful: number;
  /** Reels marked worth it this week, newest first. */
  worthIt: { id: string; title: string; channelTitle: string; topicId: TopicId }[];
}

export interface TodaySummary extends DailyStatus {
  byTopic: { topicId: TopicId; count: number }[];
  helpful: number;
}

export interface ApiError {
  error: string;
  details?: unknown;
}

export interface AdminStats {
  quota: { used: number; budget: number; source: string };
  users: number;
  videos: number;
  openReports: number;
}

export interface ReportedReel {
  videoId: string;
  count: number;
  lastReportedAt: number;
  title: string | null;
  channelTitle: string | null;
  topicId: string | null;
  reasons: { reason: string; n: number }[];
  notes: string[];
}

export interface Passkey {
  id: string;
  name: string;
  createdAt: number;
  lastUsedAt: number | null;
}

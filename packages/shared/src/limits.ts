/** Bounds on how many reels a person can watch per day. */
export const DAILY_LIMIT_MIN = 50;
export const DAILY_LIMIT_MAX = 100;
export const DAILY_LIMIT_DEFAULT = 50;

/** How many interests a person can follow at once. Fewer, deeper interests beat a firehose. */
export const MAX_TOPICS = 10;

/**
 * The calendar day (YYYY-MM-DD) for an instant in a given IANA time zone. The
 * daily limit resets at local midnight, not UTC midnight.
 */
export function dayKey(at: Date, timeZone: string): string {
  // en-CA formats dates as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(at);
}

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

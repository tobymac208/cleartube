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

/** Add (or subtract) whole days to a YYYY-MM-DD day key. */
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Options for how often to suggest a break. 0 turns the prompt off. */
export const BREAK_EVERY_OPTIONS = [0, 10, 15, 20, 30] as const;
export const BREAK_EVERY_DEFAULT = 15;

/** Max custom blocked words per person. */
export const MAX_BLOCKED_WORDS = 50;

/** Distinct reports from different people that hide a video for everyone. */
export const REPORT_HIDE_THRESHOLD = 3;

/** "HH:MM" (24-hour) to minutes after midnight. */
export function parseTime(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h! * 60 + m!;
}

/** Minutes after local midnight for an instant in a time zone. */
export function localMinutes(at: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return get("hour") * 60 + get("minute");
}

export interface QuietHours {
  /** "HH:MM", 24-hour, local time. */
  start: string;
  end: string;
}

/**
 * Whether `at` falls inside quiet hours in the person's time zone. The window
 * includes its start and excludes its end, and may wrap past midnight
 * (22:00–07:00).
 */
export function inQuietHours(at: Date, timeZone: string, quiet: QuietHours | null): boolean {
  if (!quiet) return false;
  const now = localMinutes(at, timeZone);
  const start = parseTime(quiet.start);
  const end = parseTime(quiet.end);
  return start < end ? now >= start && now < end : now >= start || now < end;
}

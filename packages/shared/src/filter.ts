/**
 * The wellbeing filter. Every video is checked here before it can reach a feed.
 *
 * The rules are deliberately simple and explainable: each rejection carries a
 * reason, so we can show people (and ourselves) why something was left out and
 * tune the lists over time. False positives (a good video blocked) are cheaper
 * than false negatives (a harmful video shown), so the lists lean strict.
 */

/** YouTube category ids that are never allowed. 25 = News & Politics. */
export const BLOCKED_CATEGORY_IDS: ReadonlySet<string> = new Set(["25"]);

export type FilterReason =
  "category" | "politics" | "distressing" | "outrage" | "clickbait" | "low-effort" | "custom";

/**
 * Terms per reason. Matched case-insensitively on word boundaries. Multi-word
 * entries match as phrases. See assessVideo for which fields each list checks.
 */
export const BLOCKED_TERMS: Record<
  Exclude<FilterReason, "category" | "clickbait" | "low-effort" | "custom">,
  string[]
> = {
  politics: [
    "election",
    "elections",
    "democrat",
    "democrats",
    "republican",
    "republicans",
    "gop",
    "maga",
    "liberals",
    "conservatives",
    "leftist",
    "leftists",
    "left-wing",
    "right-wing",
    "woke",
    "senate",
    "congress",
    "parliament",
    "president",
    "prime minister",
    "politician",
    "politicians",
    "politics",
    "political",
    "trump",
    "biden",
    "kamala",
    "immigration",
    "abortion",
    "protest",
    "protesters",
    "propaganda",
  ],
  distressing: [
    "breaking news",
    "war",
    "wars",
    "warfare",
    "invasion",
    "airstrike",
    "missile strike",
    "terror",
    "terrorist",
    "terrorism",
    "shooting",
    "mass shooting",
    "murder",
    "murdered",
    "killed",
    "death toll",
    "massacre",
    "genocide",
    "hostage",
    "crash footage",
    "tragedy",
    "tragic",
    "disaster",
    "catastrophe",
    "apocalypse",
    "doomsday",
    "collapse",
    "recession",
    "market crash",
    "layoffs",
    "pandemic",
    "outbreak",
    "suicide",
    "self harm",
    "self-harm",
  ],
  outrage: [
    "drama",
    "exposed",
    "destroys",
    "destroyed",
    "humiliated",
    "cringe",
    "rant",
    "meltdown",
    "cancelled",
    "canceled",
    "feud",
    "diss",
    "freakout",
    "karen",
    "prank",
    "gone wrong",
    // Roast/dunk content. Bare "roast"/"roasting" are left alone (cooking, coffee).
    "roasts",
    "gets roasted",
    "got roasted",
    "roasted by",
    "roast battle",
    "savage",
    "clapback",
    "claps back",
    "rips into",
    "slams",
    "goes off on",
  ],
};

/** Engagement-bait phrasing. Matched as phrases anywhere in the title. */
export const CLICKBAIT_PHRASES = [
  "you won't believe",
  "you wont believe",
  "wait for it",
  "wait till the end",
  "watch till the end",
  "watch until the end",
  "shocking",
  "insane",
  "craziest",
  "must watch",
  "omg",
  "😱",
  "🤯",
];

/**
 * Hashtags that exist to game recommendation feeds rather than describe content.
 * Matched as #hashtags in the title.
 */
export const ENGAGEMENT_HASHTAGS = [
  "viral",
  "fyp",
  "foryou",
  "foryoupage",
  "trending",
  "explore",
  "explorepage",
  "xyzbca",
  "viralvideo",
  "viralshorts",
  "trendingshorts",
];

/** A title with hashtags needs at least this many other words. */
const MIN_REAL_TITLE_WORDS = 3;

const engagementSet = new Set(ENGAGEMENT_HASHTAGS);

/** Hashtags in a title, lower-cased and without the #. */
function hashtags(title: string): string[] {
  return [...title.matchAll(/#([\p{L}\p{N}_]+)/gu)].map((m) => m[1]!.toLowerCase());
}

/** Words left in a title once hashtags, emoji and punctuation are removed. */
export function realTitleWords(title: string): number {
  return title
    .replace(/#[\p{L}\p{N}_]*/gu, " ")
    .split(/\s+/)
    .filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}

export interface FilterInput {
  title: string;
  description?: string;
  tags?: readonly string[];
  categoryId?: string;
  /** The person's own blocked words, matched like the built-in lists (title, tags, description). */
  customTerms?: readonly string[];
}

export interface FilterResult {
  allowed: boolean;
  reasons: FilterReason[];
  /** The specific terms that triggered a rejection, for debugging and tuning. */
  matches: string[];
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildMatcher(terms: readonly string[]): RegExp {
  // \b doesn't treat hyphens or apostrophes as word characters, so use explicit
  // lookarounds on letters/digits to get sensible boundaries for "left-wing" etc.
  const alternatives = terms.map(escapeRegExp).join("|");
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:${alternatives})(?![\\p{L}\\p{N}])`, "giu");
}

const matchers = Object.fromEntries(
  Object.entries(BLOCKED_TERMS).map(([reason, terms]) => [reason, buildMatcher(terms)]),
) as Record<keyof typeof BLOCKED_TERMS, RegExp>;

const clickbaitLower = CLICKBAIT_PHRASES.map((p) => p.toLowerCase());

/** True when most of the letters in the title are upper case ("THIS CHANGES EVERYTHING"). */
export function isShouty(title: string): boolean {
  const letters = title.match(/\p{L}/gu) ?? [];
  if (letters.length < 12) return false;
  const upper = letters.filter((ch) => ch !== ch.toLowerCase()).length;
  return upper / letters.length > 0.7;
}

export function assessVideo(input: FilterInput): FilterResult {
  const reasons = new Set<FilterReason>();
  const matches: string[] = [];

  if (input.categoryId && BLOCKED_CATEGORY_IDS.has(input.categoryId)) {
    reasons.add("category");
    matches.push(`category:${input.categoryId}`);
  }

  // Descriptions are long and full of boilerplate, so the softer "outrage" list
  // only looks at the title and tags; politics and distressing content are
  // checked everywhere.
  const titleAndTags = [input.title, ...(input.tags ?? [])].join("\n");
  const everything = [titleAndTags, input.description ?? ""].join("\n");
  for (const [reason, re] of Object.entries(matchers) as [FilterReason, RegExp][]) {
    re.lastIndex = 0;
    const found = (reason === "outrage" ? titleAndTags : everything).match(re);
    if (found) {
      reasons.add(reason);
      matches.push(...new Set(found.map((m) => m.toLowerCase())));
    }
  }

  const titleLower = input.title.toLowerCase();
  const bait = clickbaitLower.filter((p) => titleLower.includes(p));
  const hype = /!!|\?!|!\?/.test(input.title);
  if (bait.length > 0 || isShouty(input.title) || hype) {
    reasons.add("clickbait");
    matches.push(...bait);
    if (isShouty(input.title)) matches.push("all-caps title");
    if (hype) matches.push("hype punctuation");
  }

  // Low-effort: feed-gaming hashtags, or a title that's mostly hashtags.
  // Title only: creators often add #viral to tags out of habit, but putting it in
  // the title is a deliberate choice. (Checking tags too was stricter than wanted.)
  const gaming = hashtags(input.title)
    .filter((h) => engagementSet.has(h))
    .map((h) => `#${h}`);
  // Only when hashtags are present: a genuinely short title ("Knife skills") is fine.
  const tooFewWords =
    hashtags(input.title).length > 0 && realTitleWords(input.title) < MIN_REAL_TITLE_WORDS;
  if (gaming.length > 0 || tooFewWords) {
    reasons.add("low-effort");
    matches.push(...new Set(gaming.map((g) => g.toLowerCase())));
    if (tooFewWords) matches.push("mostly hashtags");
  }

  if (input.customTerms && input.customTerms.length > 0) {
    const found = everything.match(buildMatcher(input.customTerms));
    if (found) {
      reasons.add("custom");
      matches.push(...new Set(found.map((m) => m.toLowerCase())));
    }
  }

  return { allowed: reasons.size === 0, reasons: [...reasons], matches };
}

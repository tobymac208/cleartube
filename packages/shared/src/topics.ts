/**
 * The catalogue of interests a person can pick from. Each topic maps to a set of
 * search queries used to find Shorts, and optionally the YouTube category ids we
 * expect good results to come from.
 */
export interface Topic {
  id: string;
  label: string;
  emoji: string;
  /** Search queries rotated through when refreshing this topic's content. */
  queries: readonly string[];
}

export const TOPICS = [
  {
    id: "coding",
    label: "Coding",
    emoji: "💻",
    queries: ["programming tips", "coding tutorial", "software engineering explained"],
  },
  {
    id: "cars",
    label: "Cars",
    emoji: "🚗",
    queries: ["how engines work", "car maintenance tips", "car engineering explained"],
  },
  {
    id: "martial-arts",
    label: "Martial arts",
    emoji: "🥋",
    queries: ["martial arts technique", "jiu jitsu technique", "boxing fundamentals"],
  },
  {
    id: "electronics",
    label: "Electronics",
    emoji: "🔌",
    queries: ["electronics explained", "arduino project", "soldering tips"],
  },
  {
    id: "science",
    label: "Science",
    emoji: "🔬",
    queries: ["science explained", "physics explained", "chemistry experiment"],
  },
  {
    id: "space",
    label: "Space",
    emoji: "🪐",
    queries: ["astronomy facts", "how rockets work", "space exploration explained"],
  },
  {
    id: "math",
    label: "Math",
    emoji: "📐",
    queries: ["math explained", "math puzzle", "geometry visualized"],
  },
  {
    id: "cooking",
    label: "Cooking",
    emoji: "🍳",
    queries: ["cooking technique", "easy recipe", "knife skills"],
  },
  {
    id: "fitness",
    label: "Fitness",
    emoji: "🏋️",
    queries: ["exercise form tips", "mobility routine", "strength training basics"],
  },
  {
    id: "woodworking",
    label: "Woodworking",
    emoji: "🪚",
    queries: ["woodworking tips", "woodworking joinery", "hand tool woodworking"],
  },
  {
    id: "diy",
    label: "DIY & repair",
    emoji: "🛠️",
    queries: ["home repair tips", "diy fix", "how to repair"],
  },
  {
    id: "music",
    label: "Music",
    emoji: "🎸",
    queries: ["music theory explained", "guitar lesson", "piano tips"],
  },
  {
    id: "history",
    label: "History",
    emoji: "🏛️",
    queries: ["history explained", "ancient history facts", "history of inventions"],
  },
  {
    id: "design",
    label: "Design & art",
    emoji: "🎨",
    queries: ["drawing tips", "graphic design tips", "art technique"],
  },
  {
    id: "photography",
    label: "Photography",
    emoji: "📷",
    queries: ["photography tips", "camera settings explained", "photo composition"],
  },
  {
    id: "nature",
    label: "Nature & animals",
    emoji: "🌿",
    queries: ["animal facts", "nature documentary short", "how plants work"],
  },
  {
    id: "gardening",
    label: "Gardening",
    emoji: "🌱",
    queries: ["gardening tips", "how to grow vegetables", "houseplant care"],
  },
  {
    id: "chess",
    label: "Chess",
    emoji: "♟️",
    queries: ["chess tactics", "chess opening explained", "chess puzzle"],
  },
  {
    id: "languages",
    label: "Languages",
    emoji: "🗣️",
    queries: ["language learning tips", "learn spanish phrases", "etymology"],
  },
  {
    id: "personal-finance",
    label: "Personal finance",
    emoji: "💡",
    queries: ["budgeting tips", "personal finance basics", "how compound interest works"],
  },
] as const satisfies readonly Topic[];

export type TopicId = (typeof TOPICS)[number]["id"];

export const TOPIC_IDS = TOPICS.map((t) => t.id) as [TopicId, ...TopicId[]];

const byId = new Map<string, Topic>(TOPICS.map((t) => [t.id, t]));

export function getTopic(id: string): Topic | undefined {
  return byId.get(id);
}

export function isTopicId(id: string): id is TopicId {
  return byId.has(id);
}

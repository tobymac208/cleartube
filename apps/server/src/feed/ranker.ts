import type { TopicId } from "@cleartube/shared";

/** Never show the same topic more than this many times in a row when others are available. */
const MAX_RUN = 2;

/**
 * Interleave candidates from each topic, choosing each slot's topic at random in
 * proportion to the person's interest weights. Within a topic, candidates are
 * taken in the order given (see `personalisePools`). Pure and deterministic
 * given `rng`.
 *
 * @param recent topics of the most recently viewed reels (oldest first), so runs
 *   are avoided across batch boundaries too.
 */
export function rankFeed<T extends { topicId: TopicId }>(
  pools: ReadonlyMap<TopicId, readonly T[]>,
  weights: ReadonlyMap<TopicId, number>,
  count: number,
  rng: () => number = Math.random,
  recent: readonly TopicId[] = [],
): T[] {
  const queues = new Map([...pools].map(([t, vs]) => [t, [...vs]]));
  const history = [...recent];
  const out: T[] = [];

  while (out.length < count) {
    const available = [...queues].filter(([, q]) => q.length > 0).map(([t]) => t);
    if (available.length === 0) break;

    const tail = history.slice(-MAX_RUN);
    const onARun = tail.length === MAX_RUN && tail.every((t) => t === tail[0]) ? tail[0] : null;
    const eligible =
      available.length > 1 && onARun ? available.filter((t) => t !== onARun) : available;

    const topic = weightedPick(eligible, (t) => Math.max(weights.get(t) ?? 1, 0.01), rng);
    out.push(queues.get(topic)!.shift()!);
    history.push(topic);
  }
  return out;
}

function weightedPick<T>(items: readonly T[], weight: (t: T) => number, rng: () => number): T {
  const total = items.reduce((sum, t) => sum + weight(t), 0);
  let r = rng() * total;
  for (const item of items) {
    r -= weight(item);
    if (r < 0) return item;
  }
  return items[items.length - 1]!;
}

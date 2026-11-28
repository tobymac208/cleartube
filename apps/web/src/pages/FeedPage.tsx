import {
  getTopic,
  type DailyStatus,
  type FeedResponse,
  type TodaySummary,
  type Video,
} from "@cleartube/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { api, ApiError } from "../api";
import { useAuth } from "../auth";
import { ReportReel, WhySeeing } from "../components/ReelInfo";
import { ReelPlayer } from "../components/ReelPlayer";

type Phase = "loading" | "watching" | "done" | "exhausted" | "quiet" | "error";

/**
 * Responses can arrive out of order (a feed fetch started before a view was
 * recorded), so never let an older count overwrite a newer one.
 */
function freshest(prev: DailyStatus | null, next: DailyStatus): DailyStatus {
  if (prev && prev.day === next.day && prev.viewedToday > next.viewedToday) return prev;
  return next;
}

function topicLabel(id: string): string {
  return getTopic(id)?.label ?? id;
}

export function FeedPage() {
  const [queue, setQueue] = useState<Video[]>([]);
  const [status, setStatus] = useState<DailyStatus | null>(null);
  const [phase, setPhase] = useState<Phase>("loading");
  const [votes, setVotes] = useState<Record<string, 1 | -1>>({});
  const { user } = useAuth();
  const breakEvery = user?.breakEvery ?? 0;
  /** The view count a break prompt is showing for, and the last one dismissed. */
  const [breakAt, setBreakAt] = useState<number | null>(null);
  const [breakDismissed, setBreakDismissed] = useState<number | null>(null);
  /** Today's count when the page opened: boundaries already passed then don't prompt. */
  const breakBaseline = useRef<number | null>(null);
  const fetching = useRef(false);
  const queued = useRef(new Set<string>());
  /** Mirrors queue.length so loadMore can read it without re-creating the callback. */
  const queueLength = useRef(0);

  const current = queue[0];

  const applyFeed = useCallback((res: FeedResponse) => {
    breakBaseline.current ??= res.viewedToday;
    setStatus((prev) => freshest(prev, res));
    const fresh = res.items.filter((v) => !queued.current.has(v.id));
    fresh.forEach((v) => queued.current.add(v.id));
    if (res.quiet) {
      setPhase("quiet");
    } else if (res.limitReached) {
      setPhase("done");
    } else if (fresh.length === 0 && queueLength.current === 0) {
      setPhase("exhausted");
    } else {
      queueLength.current += fresh.length;
      setQueue((q) => [...q, ...fresh]);
      setPhase("watching");
    }
  }, []);

  const onFeedError = useCallback((err: unknown) => {
    console.error(err);
    setPhase("error");
  }, []);

  /** Fetch the next small batch. Called from event handlers, never on a timer or scroll. */
  const loadMore = useCallback(() => {
    if (fetching.current) return;
    fetching.current = true;
    api
      .feed()
      .then(applyFeed, onFeedError)
      .finally(() => {
        fetching.current = false;
      });
  }, [applyFeed, onFeedError]);

  // Initial load.
  useEffect(() => {
    let cancelled = false;
    fetching.current = true;
    api
      .feed()
      .then(
        (res) => !cancelled && applyFeed(res),
        (err: unknown) => !cancelled && onFeedError(err),
      )
      .finally(() => {
        fetching.current = false;
      });
    return () => {
      cancelled = true;
    };
  }, [applyFeed, onFeedError]);

  const advance = useCallback(() => {
    queueLength.current = Math.max(queueLength.current - 1, 0);
    setQueue((q) => q.slice(1));
    // Keep a buffer of one reel: fetch the next batch as the last one comes up.
    if (queueLength.current <= 1) loadMore();
  }, [loadMore]);

  // Count the reel on screen against today's limit (idempotent server-side).
  useEffect(() => {
    if (!current) return;
    let cancelled = false;
    api.recordView(current.id).then(
      (s) => !cancelled && setStatus((prev) => freshest(prev, s)),
      (err: unknown) => {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 410)
          advance(); // hidden by reports: skip
        else if (err instanceof ApiError && err.status === 429) setPhase("done");
        else if (err instanceof ApiError && err.body.quiet) setPhase("quiet");
        else console.error(err);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [current, advance]);

  const next = useCallback(() => {
    if (status?.limitReached) {
      setPhase("done");
      return;
    }
    // Every `breakEvery` reels, pause and suggest a break before the next one. Uses
    // the last boundary reached, so a count that jumps past a multiple still prompts.
    const watched = status?.viewedToday ?? 0;
    if (breakEvery > 0) {
      const boundary = Math.floor(watched / breakEvery) * breakEvery;
      const handled = Math.max(
        Math.floor((breakBaseline.current ?? 0) / breakEvery) * breakEvery,
        breakDismissed ?? 0,
      );
      if (boundary > 0 && boundary > handled) {
        setBreakAt(boundary);
        return;
      }
    }
    advance();
  }, [status?.limitReached, status?.viewedToday, breakEvery, breakDismissed, advance]);

  const keepGoing = useCallback(() => {
    setBreakDismissed(breakAt);
    setBreakAt(null);
    advance();
  }, [breakAt, advance]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (phase !== "watching" || e.target instanceof HTMLInputElement) return;
      if (e.key === "ArrowDown" || e.key === "j") {
        e.preventDefault();
        next();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase, next]);

  async function vote(video: Video, value: 1 | -1) {
    setVotes((v) => ({ ...v, [video.id]: value }));
    try {
      await api.feedback({ videoId: video.id, value });
    } catch (err) {
      console.error(err);
    }
  }

  if (phase === "done") return <DoneForToday />;
  if (phase === "quiet") {
    return (
      <section className="center-screen narrow">
        <div className="done-mark" aria-hidden="true">
          ☾
        </div>
        <h1>Quiet hours</h1>
        <p className="muted">
          Your feed is resting
          {user?.quietHours ? ` until ${user.quietHours.end}` : ""}. You set this in{" "}
          <Link to="/settings">Settings</Link>.
        </p>
      </section>
    );
  }
  if (breakAt !== null) {
    return (
      <section className="center-screen narrow">
        <div className="done-mark" aria-hidden="true">
          ☕
        </div>
        <h1>Time for a breather?</h1>
        <p className="muted">
          You&apos;ve watched {breakAt} reels today. Stretch, grab some water, or try something you
          just learned.
        </p>
        <div className="row">
          <Link to="/week" className="button-link">
            I&apos;m done for now
          </Link>
          <button type="button" className="primary" onClick={keepGoing}>
            Keep going
          </button>
        </div>
      </section>
    );
  }
  if (phase === "error") {
    return (
      <div className="center-screen">
        <p role="alert">Couldn&apos;t load your feed.</p>
        <button type="button" onClick={loadMore}>
          Try again
        </button>
      </div>
    );
  }
  if (phase === "exhausted") {
    return (
      <div className="center-screen narrow">
        <h1>That&apos;s everything for now</h1>
        <p className="muted">
          You&apos;ve seen all the reels that passed our filter for your interests. More are fetched
          every few hours, or you can <Link to="/settings">add interests</Link>.
        </p>
      </div>
    );
  }
  if (phase === "loading" || !current) {
    return (
      <p className="center-screen muted" role="status">
        Loading your feed…
      </p>
    );
  }

  const isLast = status?.remaining === 0;

  return (
    <section className="feed">
      {status && <DailyProgress status={status} />}
      <ReelPlayer key={current.id} video={current} topicLabel={topicLabel(current.topicId)} />
      <WhySeeing key={`why-${current.id}`} topicLabel={topicLabel(current.topicId)} />
      <div className="reel-actions">
        <div className="vote" role="group" aria-label="Was this worth your time?">
          <button
            type="button"
            aria-pressed={votes[current.id] === 1}
            onClick={() => void vote(current, 1)}
          >
            👍 Worth it
          </button>
          <button
            type="button"
            aria-pressed={votes[current.id] === -1}
            onClick={() => void vote(current, -1)}
          >
            👎 Not for me
          </button>
        </div>
        <button type="button" className="primary" onClick={next}>
          {isLast ? "Finish for today" : "Next reel ↓"}
        </button>
      </div>
      {isLast && <p className="muted small center">This is your last reel for today.</p>}
      <ReportReel key={`report-${current.id}`} video={current} />
    </section>
  );
}

function DailyProgress({ status }: { status: DailyStatus }) {
  return (
    <div className="progress">
      <div
        className="progress-bar"
        role="progressbar"
        aria-label="Reels watched today"
        aria-valuemin={0}
        aria-valuemax={status.limit}
        aria-valuenow={status.viewedToday}
      >
        <span style={{ width: `${Math.min((status.viewedToday / status.limit) * 100, 100)}%` }} />
      </div>
      <span className="small muted">
        {status.viewedToday} / {status.limit} today
      </span>
    </div>
  );
}

function DoneForToday() {
  const [summary, setSummary] = useState<TodaySummary | null>(null);
  useEffect(() => {
    api.today().then(setSummary, console.error);
  }, []);

  return (
    <section className="center-screen narrow done">
      <div className="done-mark" aria-hidden="true">
        ✓
      </div>
      <h1>You&apos;re done for today</h1>
      {summary && (
        <>
          <p className="muted">
            You watched {summary.viewedToday} reels
            {summary.helpful > 0 && <> and found {summary.helpful} worth it</>}.
          </p>
          {summary.byTopic.length > 0 && (
            <ul className="topic-summary">
              {summary.byTopic.map((t) => (
                <li key={t.topicId}>
                  <span>{topicLabel(t.topicId)}</span>
                  <span className="muted">{t.count}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      <p className="muted">
        Your feed resets at midnight. Maybe go try something you just learned?
      </p>
    </section>
  );
}

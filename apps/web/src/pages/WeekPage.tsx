import { getTopic, type WeekSummary } from "@cleartube/shared";
import { useEffect, useState } from "react";
import { api } from "../api";

function weekday(day: string): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString(undefined, {
    weekday: "short",
    timeZone: "UTC",
  });
}

/** A gentle look back at the last seven days. */
export function WeekPage() {
  const [week, setWeek] = useState<WeekSummary | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    api.week().then(setWeek, () => setError(true));
  }, []);

  if (error)
    return (
      <p role="alert" className="center-screen">
        Couldn&apos;t load your week.
      </p>
    );
  if (!week)
    return (
      <p className="center-screen muted" role="status">
        Loading…
      </p>
    );

  const max = Math.max(...week.days.map((d) => d.count), 1);
  return (
    <section className="narrow">
      <h1>Your week</h1>
      <p className="muted">
        {week.total === 0
          ? "Nothing watched in the last seven days."
          : `${week.total} reels over ${week.activeDays} ${week.activeDays === 1 ? "day" : "days"}, ${week.helpful} worth it.`}
      </p>

      <div className="card">
        <h2>Reels per day</h2>
        <ol className="week-bars" aria-label="Reels watched per day">
          {week.days.map((d) => (
            <li key={d.day}>
              <span className="bar" style={{ height: `${(d.count / max) * 100}%` }} />
              <span className="small muted">{weekday(d.day)}</span>
              <span className="visually-hidden">: {d.count} reels</span>
              <span className="small" aria-hidden="true">
                {d.count}
              </span>
            </li>
          ))}
        </ol>
      </div>

      {week.byTopic.length > 0 && (
        <div className="card">
          <h2>What you explored</h2>
          <ul className="topic-summary">
            {week.byTopic.map((t) => (
              <li key={t.topicId}>
                <span>{getTopic(t.topicId)?.label ?? t.topicId}</span>
                <span className="muted">{t.count}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="card">
        <h2>Worth it</h2>
        {week.worthIt.length === 0 ? (
          <p className="muted small">
            Reels you mark 👍 &ldquo;Worth it&rdquo; will be listed here to revisit.
          </p>
        ) : (
          <ul className="worth-list">
            {week.worthIt.map((v) => (
              <li key={v.id}>
                {v.id.startsWith("demo-") ? (
                  v.title
                ) : (
                  <a
                    href={`https://www.youtube.com/shorts/${encodeURIComponent(v.id)}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {v.title}
                  </a>
                )}
                <span className="muted small"> · {v.channelTitle}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

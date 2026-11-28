import { getTopic, type AdminStats, type ReportedReel } from "@cleartube/shared";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api } from "../api";

const REASON_LABELS: Record<string, string> = {
  politics: "political",
  distressing: "distressing",
  outrage: "outrage",
  clickbait: "clickbait",
  "low-effort": "low effort",
  other: "other",
};

/** Moderation and operations for accounts listed in ADMIN_EMAILS. */
export function AdminPage() {
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [reports, setReports] = useState<ReportedReel[] | null>(null);
  const [terms, setTerms] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(() => {
    Promise.all([api.admin.stats(), api.admin.reports(), api.admin.terms()]).then(
      ([s, r, t]) => {
        setStats(s);
        setReports(r);
        setTerms(t);
      },
      (err: unknown) => setError(err instanceof Error ? err.message : "Couldn't load"),
    );
  }, []);

  useEffect(reload, [reload]);

  async function act(fn: () => Promise<void>) {
    setError(null);
    try {
      await fn();
      reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Action failed");
    }
  }

  function onAddTerm(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const term = String(new FormData(form).get("term")).trim();
    if (term.length < 2) return;
    void act(async () => {
      await api.admin.addTerm(term);
      form.reset();
    });
  }

  return (
    <section className="narrow admin">
      <h1>Admin</h1>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}

      {stats && (
        <div className="card">
          <h2>Today</h2>
          <dl className="stats">
            <div>
              <dt>YouTube quota</dt>
              <dd>
                {stats.quota.source === "youtube"
                  ? `${stats.quota.used.toLocaleString()} / ${stats.quota.budget.toLocaleString()}`
                  : "Demo content"}
              </dd>
            </div>
            <div>
              <dt>Accounts</dt>
              <dd>{stats.users}</dd>
            </div>
            <div>
              <dt>Cached reels</dt>
              <dd>{stats.videos}</dd>
            </div>
            <div>
              <dt>Open reports</dt>
              <dd>{stats.openReports}</dd>
            </div>
          </dl>
        </div>
      )}

      <div className="card">
        <h2>Reported reels</h2>
        {reports === null ? (
          <p className="muted small">Loading…</p>
        ) : reports.length === 0 ? (
          <p className="muted small">Nothing waiting for review.</p>
        ) : (
          <ul className="report-queue">
            {reports.map((r) => (
              <li key={r.videoId}>
                <p>
                  <strong>{r.title ?? r.videoId}</strong>
                  <span className="muted small">
                    {" "}
                    · {r.channelTitle ?? "unknown channel"}
                    {r.topicId && ` · ${getTopic(r.topicId)?.label ?? r.topicId}`}
                  </span>
                </p>
                <p className="small">
                  {r.count} {r.count === 1 ? "report" : "reports"}:{" "}
                  {r.reasons
                    .map((x) => `${REASON_LABELS[x.reason] ?? x.reason} ×${x.n}`)
                    .join(", ")}
                </p>
                {r.notes.length > 0 && (
                  <ul className="notes small muted">
                    {r.notes.map((n, i) => (
                      <li key={i}>&ldquo;{n}&rdquo;</li>
                    ))}
                  </ul>
                )}
                <div className="row">
                  {!r.videoId.startsWith("demo-") && (
                    <a
                      className="button-link"
                      href={`https://www.youtube.com/shorts/${encodeURIComponent(r.videoId)}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Watch on YouTube
                    </a>
                  )}
                  <button
                    type="button"
                    className="danger-button"
                    onClick={() => void act(() => api.admin.decide(r.videoId, "removed"))}
                  >
                    Remove for everyone
                  </button>
                  <button
                    type="button"
                    onClick={() => void act(() => api.admin.decide(r.videoId, "allowed"))}
                  >
                    Allow
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="card">
        <h2>Filter terms</h2>
        <p className="muted small">
          Extra words or phrases blocked for everyone, on top of the built-in lists. Applied to
          cached reels straight away; removing one restores them.
        </p>
        {terms.length > 0 && (
          <ul className="chips" aria-label="Filter terms">
            {terms.map((t) => (
              <li key={t} className="chip">
                {t}
                <button
                  type="button"
                  aria-label={`Remove ${t}`}
                  onClick={() => void act(() => api.admin.removeTerm(t))}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        )}
        <form className="inline-form" onSubmit={onAddTerm}>
          <label className="visually-hidden" htmlFor="admin-term">
            Term to block for everyone
          </label>
          <input id="admin-term" name="term" placeholder="e.g. giveaway" maxLength={60} />
          <button type="submit">Add</button>
        </form>
      </div>
    </section>
  );
}

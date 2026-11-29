import { REPORT_REASONS, type ReportReason, type Video } from "@cleartube/shared";
import { useState, type FormEvent } from "react";
import { Link } from "react-router";
import { api } from "../api";

const REASON_LABELS: Record<ReportReason, string> = {
  politics: "Political",
  distressing: "Distressing or bad news",
  outrage: "Outrage or drama",
  clickbait: "Clickbait or misleading",
  "low-effort": "Low effort or spam",
  other: "Something else",
};

/** Plain-language explanation of why this reel is in the feed. */
export function WhySeeing({ topicLabel }: { topicLabel: string }) {
  return (
    <details className="why">
      <summary>Why am I seeing this?</summary>
      <p className="small">
        You follow <strong>{topicLabel}</strong>. Topics you mark &ldquo;worth it&rdquo; show up a
        little more often, and the ones you mark &ldquo;not for me&rdquo; a little less.
      </p>
      <p className="small">
        Within a topic, reels from channels you found worth it and on the same sub-topics come
        first, as do well-liked, educational reels. A channel stops appearing once you&apos;ve
        marked it &ldquo;not for me&rdquo; at least twice and more often than &ldquo;worth
        it&rdquo;.
      </p>
      <p className="small">
        It also passed ClearTube&apos;s filter: no politics, distressing news, outrage, clickbait or
        low-effort signals, and none of your own blocked words.{" "}
        <Link to="/filter">How the filter works</Link>
      </p>
    </details>
  );
}

/** Report a reel that slipped through the filter. */
export function ReportReel({ video }: { video: Video }) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">("idle");

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setState("busy");
    try {
      await api.report({
        videoId: video.id,
        reason: String(form.get("reason")) as ReportReason,
        note: String(form.get("note") ?? "") || undefined,
      });
      setState("done");
    } catch {
      setState("error");
    }
  }

  if (state === "done") {
    return (
      <p role="status" className="small muted">
        Thanks. Reports like this help keep ClearTube clean for everyone.
      </p>
    );
  }
  if (!open) {
    return (
      <button type="button" className="link-button small" onClick={() => setOpen(true)}>
        Report this reel
      </button>
    );
  }
  return (
    <form className="report card" onSubmit={(e) => void onSubmit(e)}>
      <fieldset>
        <legend>What&apos;s wrong with it?</legend>
        {REPORT_REASONS.map((r, i) => (
          <label key={r} className="radio">
            <input type="radio" name="reason" value={r} defaultChecked={i === 0} />{" "}
            {REASON_LABELS[r]}
          </label>
        ))}
      </fieldset>
      <label>
        Anything to add? <span className="muted small">(optional)</span>
        <input name="note" maxLength={500} />
      </label>
      {state === "error" && (
        <p role="alert" className="error small">
          Couldn&apos;t send the report. Please try again.
        </p>
      )}
      <div className="row">
        <button type="submit" disabled={state === "busy"}>
          Send report
        </button>
        <button type="button" className="link-button" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}

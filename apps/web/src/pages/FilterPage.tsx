import {
  BLOCKED_TERMS,
  CLICKBAIT_PHRASES,
  ENGAGEMENT_HASHTAGS,
  REPORT_HIDE_THRESHOLD,
} from "@cleartube/shared";
import { Link } from "react-router";

function Examples({ terms, max = 12 }: { terms: readonly string[]; max?: number }) {
  return (
    <p className="muted small">
      For example:{" "}
      {terms
        .slice(0, max)
        .map((t) => `“${t}”`)
        .join(", ")}
      {terms.length > max ? `, and ${terms.length - max} more.` : "."}
    </p>
  );
}

/** A plain explanation of the wellbeing filter, built from the same lists the server uses. */
export function FilterPage() {
  return (
    <section className="narrow">
      <h1>How the filter works</h1>
      <p className="muted">
        Every reel is checked before it reaches your feed, when it&apos;s fetched and again when
        it&apos;s shown, so new rules apply straight away. ClearTube leans strict: it&apos;s better
        to skip a good reel than to show you a harmful one.
      </p>
      <p className="muted small">
        The filter, your topics and the daily limit are ClearTube&apos;s choices, not limits set by
        YouTube. Everything else is still on{" "}
        <a href="https://www.youtube.com" target="_blank" rel="noopener noreferrer">
          YouTube
        </a>{" "}
        itself.
      </p>

      <div className="card">
        <h2>Politics</h2>
        <p>
          YouTube&apos;s whole News &amp; Politics category is excluded, plus political terms
          anywhere in a reel&apos;s title, tags or description.
        </p>
        <Examples terms={BLOCKED_TERMS.politics} />
      </div>
      <div className="card">
        <h2>Distressing news</h2>
        <p>War, violence, disasters and doom: the things that make scrolling feel worse.</p>
        <Examples terms={BLOCKED_TERMS.distressing} />
      </div>
      <div className="card">
        <h2>Outrage and drama</h2>
        <p>Feuds, roasts and pile-ons, checked in titles and tags.</p>
        <Examples terms={BLOCKED_TERMS.outrage} />
      </div>
      <div className="card">
        <h2>Clickbait</h2>
        <p>
          Bait phrases, ALL-CAPS titles, and hype punctuation like &ldquo;?!&rdquo; and
          &ldquo;!!&rdquo;.
        </p>
        <Examples terms={CLICKBAIT_PHRASES} />
      </div>
      <div className="card">
        <h2>Low effort</h2>
        <p>
          Titles that are mostly hashtags, or that use hashtags meant to game recommendation feeds.
        </p>
        <Examples terms={ENGAGEMENT_HASHTAGS.map((h) => `#${h}`)} />
      </div>
      <div className="card">
        <h2>Your own words</h2>
        <p>
          Add words you never want to see in <Link to="/settings">Settings</Link>. They&apos;re
          matched as whole words, so &ldquo;crypto&rdquo; won&apos;t block
          &ldquo;cryptography&rdquo;.
        </p>
      </div>
      <div className="card">
        <h2>Reports</h2>
        <p>
          If something slips through, use &ldquo;Report this reel&rdquo;. Once{" "}
          {REPORT_HIDE_THRESHOLD} different people report a reel, it&apos;s hidden for everyone, and
          reports help us tune these lists.
        </p>
      </div>
    </section>
  );
}

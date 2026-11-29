import type { Video } from "@cleartube/shared";
import { useState } from "react";

interface Props {
  video: Video;
  topicLabel: string;
}

function formatDuration(s: number | null): string | null {
  if (s === null) return null;
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/**
 * Click-to-play: nothing loads or autoplays until the person chooses to watch.
 * Embeds use youtube-nocookie.com so nothing is tracked before playing.
 */
export function ReelPlayer({ video, topicLabel }: Props) {
  const [playing, setPlaying] = useState(false);
  const duration = formatDuration(video.durationSeconds);

  return (
    <article className="reel" aria-label={video.title}>
      <div className="reel-frame">
        {video.demo ? (
          <div className="reel-demo">
            <span className="badge">Demo reel</span>
            <p>{video.title}</p>
            <p className="muted small">
              Set <code>YOUTUBE_API_KEY</code> on the server to load real Shorts.
            </p>
          </div>
        ) : playing ? (
          <iframe
            src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(video.id)}?autoplay=1&playsinline=1&rel=0&modestbranding=1`}
            title={video.title}
            allow="autoplay; encrypted-media; picture-in-picture"
            allowFullScreen
            // YouTube refuses to play (error 153) without a Referer identifying the
            // embedding site. The rest of the app sends no referrer at all (it
            // protects one-time tokens in URLs); here, only our origin is sent.
            referrerPolicy="strict-origin-when-cross-origin"
          />
        ) : (
          <button type="button" className="reel-poster" onClick={() => setPlaying(true)}>
            {video.thumbnailUrl && <img src={video.thumbnailUrl} alt="" loading="lazy" />}
            <span className="play" aria-hidden="true">
              ▶
            </span>
            <span className="visually-hidden">Play {video.title}</span>
          </button>
        )}
      </div>
      <div className="reel-meta">
        <h2>{video.title}</h2>
        <p className="muted small">
          <span className="badge subtle">{topicLabel}</span> {video.channelTitle}
          {duration && <> · {duration}</>}
        </p>
      </div>
    </article>
  );
}

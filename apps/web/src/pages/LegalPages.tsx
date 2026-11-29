import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { api } from "../api";
import { LegalFooter } from "../components/LegalFooter";
import { Logo } from "../components/Layout";

export const LEGAL_UPDATED = "29 November 2026";
const YOUTUBE_TERMS = "https://www.youtube.com/t/terms";
const GOOGLE_PRIVACY = "https://policies.google.com/privacy";

function useContactEmail(): string | null {
  const [email, setEmail] = useState<string | null>(null);
  useEffect(() => {
    api
      .config()
      .then((c) => setEmail(c.contactEmail))
      .catch(() => {});
  }, []);
  return email;
}

/** Public pages, readable before signing up, with a way back into the app. */
function LegalShell({ title, children }: { title: string; children: ReactNode }) {
  useEffect(() => {
    document.title = `${title} · Melwroll`;
  }, [title]);
  return (
    <div className="app">
      <header className="topbar">
        <Link to="/feed" className="logo-link" aria-label="Melwroll home">
          <Logo />
        </Link>
      </header>
      <main className="content" id="main" tabIndex={-1}>
        <article className="narrow legal">
          <h1>{title}</h1>
          <p className="muted small">Last updated {LEGAL_UPDATED}</p>
          {children}
        </article>
      </main>
      <LegalFooter />
    </div>
  );
}

export function PrivacyPage() {
  const contact = useContactEmail();
  return (
    <LegalShell title="Privacy Policy">
      <p>
        Melwroll shows short videos about the topics you choose. This policy explains what we
        collect, why, who else is involved, and how to delete it. We don&apos;t sell your data, show
        ads, or use third-party analytics.
      </p>

      <h2>Melwroll uses YouTube API Services</h2>
      <p>
        Videos come from YouTube through the YouTube API Services. Searches are made by our server
        and don&apos;t include anything about you. When you press play, the video loads in
        YouTube&apos;s embedded player (in its privacy-enhanced mode), and YouTube and Google
        receive information such as your IP address and how you use the player, and may store
        cookies or similar data on your device. Video thumbnails load from YouTube&apos;s servers
        too. Google handles that information under the{" "}
        <a href={GOOGLE_PRIVACY} target="_blank" rel="noopener noreferrer">
          Google Privacy Policy
        </a>
        .
      </p>

      <h2>What we collect</h2>
      <ul>
        <li>
          <strong>Your account:</strong> email address, display name, a scrypt hash of your password
          (never the password itself), time zone, and your settings (daily limit, quiet hours, break
          reminders, blocked words). If you add passkeys, their public keys and names.
        </li>
        <li>
          <strong>How you use Melwroll:</strong> the topics you follow and how much you like each,
          which reels you watched and when (to enforce your daily limit and show your week), your
          &ldquo;worth it&rdquo; and &ldquo;not for me&rdquo; ratings, and any reports you send.
        </li>
        <li>
          <strong>Security:</strong> a random sign-in token in a cookie (we store only its hash),
          your IP address for rate limiting (deleted within about an hour of the limit&apos;s window
          ending), and counts of failed sign-ins per email address (forgotten after 24 hours).
        </li>
        <li>
          <strong>Logs and errors:</strong> each request&apos;s path, status, timing and account
          number. Logs never include email addresses, passwords, query strings or request contents.
          Error reports are scrubbed of email addresses, links&apos; query strings and tokens.
        </li>
        <li>
          <strong>Video data from YouTube:</strong> titles, descriptions, tags, categories, channels
          and thumbnail links of videos we might show. This isn&apos;t about you, and it&apos;s
          refreshed or deleted within 30 days.
        </li>
      </ul>

      <h2>How we use it</h2>
      <p>
        Only to run Melwroll: signing you in and keeping your account secure, building your feed
        from your topics and ratings (your ratings also help rank channels for everyone, without
        identifying you), enforcing your daily limit and quiet hours, sending account emails, and
        fixing problems.
      </p>

      <h2>Who else is involved</h2>
      <ul>
        <li>
          <strong>YouTube and Google</strong>, as described above, when you play a video.
        </li>
        <li>
          <strong>Our email provider</strong>, which delivers verification and password emails to
          your address.
        </li>
        <li>
          <strong>Cloudflare Turnstile</strong>, when it&apos;s turned on, checks that sign-ups and
          password resets come from a person. Cloudflare sees your browser&apos;s request to its
          widget; we don&apos;t send it your IP address.
        </li>
        <li>
          <strong>Have I Been Pwned</strong> checks new passwords against known breaches. Only the
          first 5 characters of a hash of the password are sent, which can&apos;t reveal it.
        </li>
        <li>
          <strong>Our hosting and error-tracking providers</strong>, which store and process data on
          our behalf.
        </li>
      </ul>
      <p>We don&apos;t share your information with anyone else unless the law requires it.</p>

      <h2>Cookies and storage on your device</h2>
      <p>
        Melwroll sets one cookie, to keep you signed in. The app also stores its own files so it can
        load offline. YouTube&apos;s player may store its own cookies or data when you play a video,
        as described above.
      </p>

      <h2>Deleting your data</h2>
      <p>
        You can delete your account at any time in <Link to="/settings">Settings</Link>. That
        immediately deletes your account and everything above that&apos;s linked to it. Deleting
        your Melwroll account doesn&apos;t affect anything stored by YouTube or Google; to manage
        that, use your YouTube or Google account settings.
      </p>

      <h2>Contact</h2>
      <p>
        {contact ? (
          <>
            Questions or complaints about privacy: <a href={`mailto:${contact}`}>{contact}</a>.
          </>
        ) : (
          <>Questions or complaints about privacy: please contact whoever runs this Melwroll.</>
        )}
      </p>
    </LegalShell>
  );
}

export function TermsPage() {
  return (
    <LegalShell title="Terms of Use">
      <p>
        <strong>
          By using Melwroll, you agree to these terms and to be bound by the{" "}
          <a href={YOUTUBE_TERMS} target="_blank" rel="noopener noreferrer">
            YouTube Terms of Service
          </a>
          .
        </strong>{" "}
        You also agree to our <Link to="/privacy">Privacy Policy</Link>.
      </p>

      <h2>What Melwroll is</h2>
      <p>
        Melwroll shows short videos from YouTube about topics you choose, filters out content that
        tends to make people feel worse, and limits how many reels you see each day. The videos
        belong to their creators and are provided by YouTube. Melwroll isn&apos;t made, endorsed or
        sponsored by YouTube or Google.
      </p>
      <p>Melwroll was previously called ClearTube. Nothing about your account changed.</p>

      <h2>Limits are Melwroll&apos;s, not YouTube&apos;s</h2>
      <p>
        The filter, the topic choices and the daily limit are part of Melwroll&apos;s design; they
        aren&apos;t restrictions imposed by YouTube. The filter is automatic and can make mistakes
        either way. You can always watch anything on{" "}
        <a href="https://www.youtube.com" target="_blank" rel="noopener noreferrer">
          YouTube
        </a>{" "}
        itself.
      </p>

      <h2>Your account</h2>
      <p>
        Keep your sign-in details to yourself, and don&apos;t use Melwroll to break the law, attack
        the service or other people, or get around its limits by automated means. We may suspend
        accounts that do.
      </p>

      <h2>No guarantees</h2>
      <p>
        Melwroll is provided as it is, without warranties, and may change or stop. To the extent the
        law allows, we aren&apos;t liable for losses from using it.
      </p>

      <h2>Changes</h2>
      <p>
        If these terms change in a way that matters, we&apos;ll ask you to agree again before you
        keep using Melwroll.
      </p>
    </LegalShell>
  );
}

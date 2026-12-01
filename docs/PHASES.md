# Melwroll delivery phases

Each phase ends with **exit criteria**: automated tests that pin the behaviour
down so that later phases can't silently break it. A phase isn't done until its
criteria run in CI. Later phases build on earlier ones and never weaken them.

| #   | Phase                               | Status         |
| --- | ----------------------------------- | -------------- |
| 1   | Foundation & tooling                | ✅ Done        |
| 2   | Authentication & accounts           | ✅ Done (core) |
| 3   | Interests & onboarding              | ✅ Done        |
| 4   | Content pipeline & wellbeing filter | ✅ Done        |
| 5   | Feed, player & daily limit          | ✅ Done        |
| 6   | Personalisation from feedback       | ✅ Done        |
| 7   | Account recovery & verification     | ✅ Done        |
| 8   | Wellbeing & transparency features   | ✅ Done        |
| 9   | Production hardening & scale        | 🟡 Partial     |

---

## Phase 1: Foundation & tooling ✅

**Goal:** a monorepo where every change is checked automatically.

- pnpm workspace: `apps/web` (React + Vite + TypeScript), `apps/server` (Hono +
  TypeScript), `packages/shared` (schemas, types, topics, filter shared by both).
- Strict TypeScript, ESLint (typescript-eslint, react-hooks), Prettier, Vitest.
- SQLite through Node's built-in `node:sqlite` (no native build step), with
  versioned migrations tracked in `PRAGMA user_version`.
- GitHub Actions CI: format check, lint, typecheck, test, build, and a Docker
  build plus container smoke test on every PR.

**Exit criteria:** CI is green on `main`; `GET /api/health` responds in the
built container.

## Phase 2: Authentication & accounts ✅ (core)

**Goal:** sign-up and sign-in that can be trusted and won't need rework.

- Email + password sign-up and sign-in. Emails are normalised (trimmed,
  lower-cased) and unique case-insensitively.
- Passwords follow **NIST SP 800-63B rev 4** (the standard HIPAA guidance
  points to): at least 15 characters (max 200), no forced character mix; new
  passwords containing the person's email name, display name or "Melwroll",
  mostly-repeated characters (fewer than 4 distinct, or one character over half
  of it), common long passwords (a built-in list of 5,519
  from SecLists) or passwords seen in breaches (Have I Been Pwned's k-anonymity
  range API: only 5 characters of a SHA-1 hash leave the server; fails open if
  the service is down; `BREACHED_PASSWORD_CHECK=false` turns this check off
  entirely) are rejected. Applies on sign-up, reset and change; on a change,
  the new password must also differ from the current one. Sign-up asks for the
  password twice. Existing accounts keep signing in with older passwords. Hashed with
  scrypt (N=2¹⁷) and a per-user salt, compared in constant time.
- **Password-guessing protection:** after 5 wrong passwords for an email,
  password sign-in for it is paused for 1, 5, 15, 60, 240 minutes, then a day
  (failures are forgotten after 24 hours). Locked emails are refused before the
  password is checked, unknown emails lock the same way (no account discovery),
  and the owner is emailed once a day. A password reset or passkey sign-in
  lifts the lock.
- **Rate limits** stored in the database, so they survive restarts: 5 sign-ups
  per IP per hour, 20 sign-in attempts per 15 minutes, and limits on reset and
  link endpoints. Client IPs come from `X-Forwarded-For` only for the
  configured number of trusted proxy hops (`TRUST_PROXY_HOPS`).
- **Bot sign-ups:** a hidden honeypot field, plus Cloudflare Turnstile on
  sign-up and forgot password when configured (tokens checked for action and
  hostname; fails closed if Cloudflare is unreachable; the visitor's IP isn't
  sent).
- **Headers:** HSTS in production, Permissions-Policy, Cross-Origin-Opener-Policy,
  CSP with `form-action 'self'`. CI audits production dependencies and runs
  GitHub CodeQL (`security-extended`) on every PR and weekly. Login always runs a hash, so timing doesn't reveal whether an account
  exists, and returns the same error either way.
- Server-side sessions: a random 256-bit token in an `HttpOnly`, `SameSite=Lax`
  cookie (`Secure` in production). Only its SHA-256 is stored, so a leaked
  database can't be used to sign in. 30-day sliding expiry; logout revokes it.
- CSRF: Origin checking plus `SameSite` cookies and JSON-only APIs.
- Account deletion (password required) that cascades to all of the person's data.
- Security headers, including a strict CSP that only allows YouTube's
  privacy-enhanced embed domain.

**Exit criteria (`apps/server/src/routes/auth.test.ts`):** register → me →
logout → login round trip; duplicate and case-variant emails; identical errors
for wrong password vs unknown account; input validation; forged and expired
cookies rejected; rate limit returns 429 with `Retry-After`; cross-site form
posts rejected; every protected route returns 401 without a session; account
deletion removes all rows. Web guards (`apps/web/src/App.test.tsx`): signed-out
visitors go to login, signed-in visitors skip it.

Email verification, password reset and the rest of the recovery surface were
completed in Phase 7.

## Phase 3: Interests & onboarding ✅

**Goal:** the feed is built only from what a person says they care about.

- A curated catalogue of 20 constructive topics (coding, cars, martial arts,
  electronics, science, cooking, ...), each with search queries.
- Onboarding after sign-up; the feed can't be reached with no interests.
- 1–10 interests, editable any time in Settings. Changing them keeps the learned
  weights of topics that stay.

**Exit criteria:** unknown topics rejected; replacing interests works; new
accounts are routed through onboarding.

## Phase 4: Content pipeline & wellbeing filter ✅

**Goal:** only insightful, useful Shorts reach a feed. Nothing political, no
distressing news, no outrage, no clickbait.

- `YouTubeProvider`: YouTube Data API v3 search with `videoDuration=short`,
  `safeSearch=strict` and `videoEmbeddable=true`, then a `videos.list` lookup for
  category, tags, duration and embeddability. Drops anything over 3 minutes,
  private, or not embeddable.
- **Wellbeing filter** (`packages/shared/src/filter.ts`): blocks the News &
  Politics category outright; blocks political, distressing and outrage terms
  (whole-word and phrase matching) and clickbait phrasing or all-caps titles.
  Every rejection records its reasons. It runs when content is fetched and again
  when it's served, so tightening a rule also applies to cached videos.
- A shared cache per topic (default 12h), not per person, keeps YouTube quota
  use bounded no matter how many users there are. If YouTube errors, cached
  content keeps being served.
- `DemoProvider` serves offline placeholder content when no API key is set, so
  development and tests never need network access.

**Exit criteria:** filter unit tests (each category, whole-word matching, no
false positives on "software", "beef stew", photography "exposure"); provider
tests against a mocked API; an integration test showing that political, news,
distressing and clickbait videos never appear in a feed; cache sharing and
fallback when YouTube fails.

**Known limits:** keyword filtering can't catch everything. Phase 8 adds
reporting, and a classifier pass is a candidate for Phase 9.

## Phase 5: Feed, player & daily limit ✅

**Goal:** one deliberate reel at a time, with a hard daily limit.

- One reel on screen at a time; the client holds at most a small batch (5),
  with no infinite prefetch.
- Click-to-play embeds from `youtube-nocookie.com`: nothing autoplays or
  tracks before the person chooses to watch.
- Topics are interleaved by interest weight, with at most two in a row from the
  same topic. Already-seen reels are never shown again.
- **Daily limit:** 50–100 reels (default 50), enforced on the server. A view is
  counted when a reel is shown and counted only once even if reloaded. The limit
  resets at midnight in the person's own time zone. Lowering the limit applies
  immediately; raising it only applies from tomorrow, so it can't be bumped
  mid-scroll.
- A "done for today" screen summarising what was watched, by topic.

**Exit criteria:** server tests for the limit (including posting a known video
id past the limit → 429), local-midnight reset, time-zone boundaries,
idempotent views, no repeats, and deferred limit increases; ranker tests for
weighting and run-length; web tests for one-at-a-time display, no autoplay, the
last-reel flow, and the done screen.

## Phase 6: Personalisation from feedback ✅

**Goal:** the feed gets better the more someone says what was worth it, without
ever narrowing to nothing.

- **Topic weights:** 👍 "Worth it" / 👎 "Not for me" on each reel nudges that
  topic's weight (+0.15 / −0.2, clamped to 0.25–3, so an interest never
  disappears). Changing a vote replaces it rather than stacking.
- **Within a topic**, candidates are ordered by a deterministic score
  ([`feed/scoring.ts`](../apps/server/src/feed/scoring.ts)); equal scores keep
  the catalog's newest-first order. Topic interleaving is unchanged.
- **Channel signals:** +0.5 per net 👍 the person gave a channel (up to +1.5),
  −0.5 per net 👎 (down to −1). Two or more 👎 that outnumber the 👍 quietly drop
  the channel from their feed. Channels are keyed by YouTube channel id (by title
  for older rows and demo content).
- **Channel quality:** everyone's votes on a channel, shrunk towards zero with a
  prior of 5 votes, worth up to ±0.75.
- **Sub-topics:** tags shared with the person's 👍 reels in the same topic add up
  to +1. Across everyone, tags on at least 3 👍 reels in a topic (at most 3 per
  topic, generic and admin-blocked tags excluded) become extra search queries,
  such as "jiu jitsu martial arts". Searches stay per topic, so quota use is
  unchanged.
- **Evergreen, educational content:** Education, Science & Technology and Howto
  categories get +0.25. (A like-to-view ratio signal was removed in Phase 9:
  YouTube's policy III.E.4.h forbids scores derived from likes and views.)
- Ranking internals (tags, channel ids) are never sent to the client.

**Exit criteria:** deterministic ranking tests for each signal
(`apps/server/src/feed/scoring.test.ts`), learned queries
(`apps/server/src/content/catalog.test.ts`), and end-to-end channel drop/boost
through the API (`apps/server/src/routes/feed.test.ts`, "personalisation").

## Phase 7: Account recovery & verification ✅

**Goal:** finish the auth surface, so a person can always prove who they are
and get back into their account.

- **Email delivery** over SMTP (`SMTP_URL`), so any provider works: Postmark,
  Resend, SES, Mailgun. Without it, emails and their links are printed to the
  server log, so development needs no account. Sending never blocks a response.
- **One-time email tokens:** 256-bit random, stored only as SHA-256, bound to
  one purpose, single-use (consumed atomically with the change they allow), and
  short-lived: 1 hour for password reset, 24 hours for verification and email
  change. Issuing a new link voids the previous one, and links can't be
  re-requested more than once a minute.
- **Email verification:** a link is sent on sign-up. Unverified accounts can
  use the app but see a banner with a "Resend link" button. Confirming takes a
  button press, so email security scanners that open links can't use them up.
- **Password reset:** "Forgot password" always gives the same answer and sends
  in the background, so neither the response nor its timing reveals whether an
  account exists. A reset signs out every session, voids other reset links, and
  marks the email verified.
- **Change password** (current password required): other devices are signed
  out, this one stays signed in, outstanding reset links are voided, and a
  notice is emailed.
- **Change email** (password required): nothing changes until the new address
  confirms from its inbox; the old address is told about the request. A pending
  change can be cancelled, and confirming fails if the address was taken in the
  meantime.
- **Sign out everywhere** revokes every session.
- **Credential changes void outstanding links:** a password reset or change
  cancels pending reset links and email changes; confirming a new email voids
  links sent to the old address. Concurrent password changes can't overwrite
  each other.
- In production without `SMTP_URL`, emails are dropped and only their subject is
  logged, never the links (the console mailer is development-only).
- Tokens are removed from the address bar as soon as a page reads them, and
  `Referrer-Policy: no-referrer` stops them leaking to other sites.

**Exit criteria (`apps/server/src/routes/account.test.ts`,
`apps/web/src/account.test.tsx`):** verification links work once, expire, work
when signed out, and only the newest works; raw tokens are never stored; reset
answers identically for known and unknown emails and only mails real accounts;
reset tokens are single-use, expire after an hour, revoke all sessions, and
can't be swapped for other token types; failed validation doesn't use up a
token; reset requests are throttled; password change keeps the current session
only and voids reset links; email change needs confirmation, notifies the old
address, can be cancelled, and handles races for the address; sign out
everywhere revokes all sessions. The web tests cover each page and form.

**Deferred:** passkeys (WebAuthn), to Phase 9. Requiring verification before
watching is possible later but isn't on, to keep sign-up friction low.

## Phase 8: Wellbeing & transparency features ✅

**Goal:** make the feed's choices visible, and give people more ways to use it
on their own terms.

- **"Why am I seeing this?"** on every reel: the topic it came from, how
  feedback shifts topics, and that it passed the filter. Links to a **filter
  page** that explains each rule, built from the same lists the server uses.
- **Report a reel** (politics, distressing, outrage, clickbait, low effort,
  other, plus an optional note). One report per person per reel; once 3 people
  report a reel it's hidden for everyone.
- **Your own blocked words** (up to 50, whole-word, normalised) applied on top
  of the built-in filter, for your feed only.
- **Quiet hours:** a local-time window (it can wrap past midnight) when the
  feed is closed. Enforced on the server, including for reels fetched earlier.
- **Break prompt** every 10/15/20/30 reels (default 15, or off), with
  "Keep going" or "I'm done for now".
- **Weekly reflection** (`/week`): reels per day for the last 7 local days,
  active days, topics explored, and links to reels marked worth it.
- The end-of-day summary and delayed limit increases from Phase 5.

**Exit criteria:** quiet hours at window edges, across midnight, in other time
zones, through DST, and switched off (`packages/shared/src/wellbeing.test.ts`,
`apps/server/src/routes/wellbeing.test.ts`); custom words filter only that
person's feed; reports need a watched reel, count once per person, and hide at
the threshold; the weekly window rolls correctly. Web tests cover the "why"
panel, reporting, the quiet screen, the break prompt (on and off), the weekly
page and the settings (`apps/web/src/wellbeing.test.tsx`).

**Deferred:** a filter-sensitivity slider (custom words cover the need more
predictably), and a review queue for reports, which belongs with admin tooling
in Phase 9.

## Phase 9: Production hardening & scale 🟡

**Done:** a multi-stage Docker image (runs as non-root, healthcheck, SQLite on
a volume); CD publishes to GHCR only after CI passes on `main`, then deploys to
Railway with `railway up` and waits until `/api/health` reports the deployed
commit (see [DEPLOY.md](DEPLOY.md)); Dependabot.

**Done (stage 1, operations & moderation):**

- Structured JSON logs (`LOG_LEVEL`), one line per API request with a request
  ID (also returned as `X-Request-Id`), duration and status. Paths only: query
  strings, bodies, cookies and email addresses are never logged.
- YouTube quota tracking per Pacific-time quota day; content refreshes stop
  before exceeding `YOUTUBE_DAILY_QUOTA` and cached content keeps being served.
- Admin pages for verified accounts listed in `ADMIN_EMAILS`: today's quota and
  counts, a review queue of reported reels (reasons and notes) where each can
  be removed for everyone or allowed despite reports, and global filter terms,
  applied when serving so removing one is fully reversible.
- Exit criteria (`apps/server/src/routes/admin.test.ts`,
  `apps/server/src/logger.test.ts`, `apps/web/src/admin.test.tsx`).

**Done (stage 2, background refresh & end-to-end tests):**

- A background job (`REFRESH_INTERVAL_MINUTES`, default 30) refreshes stale
  topics that someone follows, most-followed first and one at a time so the
  quota check sees each search's cost. Feed requests no longer wait on YouTube
  when cached reels exist; only a topic with nothing cached waits.
- Playwright end-to-end tests (`apps/e2e`) run against the production build:
  auth redirect, CSP header, a full journey (sign up → interests → 50 reels
  with break prompts → done screen → weekly page → sign out and back in, limit
  still applied), and forgot password. A separate CI job runs them and uploads
  traces on failure.

**Done (stage 3, passkeys, PWA & accessibility):**

- **Passkeys (WebAuthn)** via `@simplewebauthn`: add or remove them in Settings
  (up to 10), and use "Sign in with a passkey" on the sign-in page. Discoverable
  credentials, so no email is needed first. Challenges are single-use, bound to
  the account that requested them, and expire after 5 minutes; signature
  counters are tracked. Passkeys are bound to the hostname in `APP_ORIGIN`.
  Passwords keep working alongside them.
- **Installable PWA:** web app manifest, PNG and maskable icons, and a minimal
  service worker. Pages are network-first with an offline fallback, and hashed
  assets are cache-first. The API and YouTube embeds are never cached.
- **Accessibility:** skip-to-content link, `<main>` landmarks on every page,
  descriptive page titles, and focus moved to the content on navigation; a
  darker accent shade for text on tinted backgrounds (WCAG AA contrast).
- Exit criteria: server passkey-flow tests
  (`apps/server/src/routes/passkeys.test.ts`), web tests
  (`apps/web/src/passkeys.test.tsx`), and end-to-end tests
  (`apps/e2e/tests/passkeys-a11y.spec.ts`): a real passkey registration and
  sign-in using Chromium's virtual authenticator, axe WCAG 2.2 AA scans of the
  main pages, the PWA manifest and service worker, and keyboard navigation.

**Done (stage 4, monitoring & YouTube API compliance):**

- **Error tracking** with any Sentry-protocol service (`ERROR_TRACKING_DSN`):
  error log lines, uncaught exceptions and unhandled rejections on the server,
  and uncaught, unhandled-rejection and render errors in the browser (posted to
  `/api/client-errors`, so the CSP stays `'self'`). No SDK: events are scrubbed
  of query strings, emails and tokens, carry no IPs, cookies or user details,
  and are deduplicated (once a minute) and capped (30 a minute). A fallback
  screen replaces a blank page when rendering fails.
- **Health for uptime monitors:** `/api/health` checks the database (503 when
  unusable) and warns, with 200, about stale content and an exhausted quota.
- **YouTube API compliance review** ([YOUTUBE_COMPLIANCE.md](YOUTUBE_COMPLIANCE.md)):
  stored video data is refreshed or deleted within 30 days (rated videos
  re-fetched with `videos.list`, removed ones deleted); Made for Kids videos
  are skipped; view and like counts are no longer fetched or used; a "Developed
  with YouTube" logo links each reel to YouTube; the player keeps YouTube's
  200×200 px minimum; Privacy Policy and Terms of Use pages, agreement required
  at sign-up and from existing accounts before the feed opens.
- Exit criteria: `apps/server/src/errors.test.ts`,
  `apps/server/src/routes/observability.test.ts` (health, client errors,
  agreement), retention and Made for Kids tests in
  `apps/server/src/content/catalog.test.ts` and `youtube.test.ts`, web tests
  (`apps/web/src/errorReporting.test.tsx`, `apps/web/src/legal.test.tsx`), and
  axe scans of `/privacy` and `/terms` in the end-to-end suite.

**Done (stage 5, live on Railway & rename):**

- First production deploy through CD on 29 November 2026, at
  https://cleartube-production.up.railway.app. The Dockerfile's `VOLUME`
  instruction was removed because Railway rejects it; the database is on a
  Railway Volume at `/data`.
- Renamed from ClearTube to **Melwroll** for YouTube's Branding Guidelines.
  Internal names that live infrastructure depends on keep `cleartube` (see
  [YOUTUBE_COMPLIANCE.md](YOUTUBE_COMPLIANCE.md)).
- The earlier Fly.io deployment was destroyed.
- **Taken down on 1 December 2026:** the Railway account was cancelled, and
  CD's deploy job is off (it runs only when the repository variable
  `DEPLOY_ENABLED` is `true`). The image is still published to GHCR.

**Next:**

- Choose hosting before deploying again (see [DEPLOY.md](DEPLOY.md)), then set
  `ERROR_TRACKING_DSN` and `CONTACT_EMAIL` there.
- Postgres (and Redis for rate limiting) for running more than one instance.
- A manual screen-reader pass (VoiceOver, NVDA) to complement the automated checks.
- Before applying for more YouTube quota: complete the API Compliance Audit
  (the app-name question is settled: ClearTube was renamed Melwroll).

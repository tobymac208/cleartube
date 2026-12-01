# Melwroll

Short-form video that's good for you. Melwroll shows Shorts about the things
you actually care about (coding, cars, martial arts, electronics, ...) and
nothing else: no politics, no doomscrolling, no outrage bait. There's a daily
limit of 50–100 reels, and when you reach it, you're done for the day.

Formerly ClearTube: some internal names (the `@cleartube/*` packages, the
`cleartube.db` file, the `cleartube-data` Docker volume and the Railway service)
keep the old name, since live infrastructure depends on them. Users only ever
see Melwroll.

See [docs/PHASES.md](docs/PHASES.md) for the delivery plan and what each phase
locks in.

## Quick start

Requires Node 26+ and pnpm 12.

```sh
pnpm install
cp .env.example .env   # optional: add YOUTUBE_API_KEY for real Shorts
pnpm dev               # web on http://localhost:5173, API on :8787
```

Without `YOUTUBE_API_KEY` the server serves built-in demo reels, so everything
works offline. To use real content, create a YouTube Data API v3 key in Google
Cloud Console and set it in `.env`.

## Scripts

| Command                      | What it does                       |
| ---------------------------- | ---------------------------------- |
| `pnpm dev`                   | Run web and API with hot reload    |
| `pnpm test`                  | Run all unit and integration tests |
| `pnpm lint`                  | ESLint                             |
| `pnpm typecheck`             | TypeScript across all packages     |
| `pnpm format`                | Prettier                           |
| `pnpm build`                 | Production build of every package  |
| `docker build -t melwroll .` | Single-container production image  |

## Layout

```
apps/
  server/   Hono API, SQLite (node:sqlite), auth, content pipeline, feed
  web/      React + Vite + TypeScript single-page app
packages/
  shared/   Zod schemas, types, topic catalogue, wellbeing filter
```

The server and web app share validation schemas, so the forms reject exactly
what the API would.

## How the feed works

1. **Interests:** a person picks 1–10 topics. Each topic has curated search
   queries.
2. **Fetch:** per topic (not per person), the server searches YouTube for Shorts
   with `safeSearch=strict`, then looks up category, tags and duration. Results
   are cached for 12 hours to stay within API quota.
3. **Filter:** every video passes through
   [`assessVideo`](packages/shared/src/filter.ts), which blocks the News &
   Politics category and political, distressing, outrage and clickbait content.
   It runs again when content is served, so rule changes apply immediately.
4. **Rank:** topics are interleaved by interest weight, with at most two reels
   in a row from the same topic. 👍/👎 feedback adjusts the weights. Within a
   topic, reels are ordered by [`scoreCandidate`](apps/server/src/feed/scoring.ts):
   channels the person found worth it, tags shared with their 👍 reels, a shared
   channel score from everyone's votes, and educational categories. Channels with repeated 👎 are left out. Tags common to 👍 reels
   also become extra search queries for the topic.
5. **Limit:** the server counts each reel shown against the day's limit, which
   resets at local midnight. Raising the limit only takes effect the next day.

## Configuration

| Variable                                      | Default                         | Notes                                                                  |
| --------------------------------------------- | ------------------------------- | ---------------------------------------------------------------------- |
| `PORT`                                        | `8787` (`8080` in Docker)       |                                                                        |
| `DATABASE_PATH`                               | `./cleartube.db`                | `/data/cleartube.db` in Docker (a volume)                              |
| `APP_ORIGIN`                                  | `http://localhost:5173`         | Origin allowed to make state-changing calls                            |
| `YOUTUBE_API_KEY`                             | (empty)                         | Empty means demo content                                               |
| `CONTENT_CACHE_HOURS`                         | `12`                            | Per-topic cache lifetime                                               |
| `WEB_DIST_PATH`                               | (empty)                         | Serve the built web app from the API                                   |
| `SMTP_URL`                                    | (empty)                         | Any SMTP provider; empty prints emails to the log                      |
| `MAIL_FROM`                                   | `Melwroll <no-reply@localhost>` | Sender address                                                         |
| `ADMIN_EMAILS`                                | (empty)                         | Comma-separated; verified accounts get `/admin`                        |
| `YOUTUBE_DAILY_QUOTA`                         | `10000`                         | Refreshes stop before exceeding it                                     |
| `LOG_LEVEL`                                   | `info`                          | JSON logs: `debug`, `info`, `warn`, `error`                            |
| `REFRESH_INTERVAL_MINUTES`                    | `30`                            | Background topic refresh; `0` turns it off                             |
| `BREACHED_PASSWORD_CHECK`                     | `true`                          | Check new passwords against Have I Been Pwned                          |
| `TRUST_PROXY_HOPS`                            | `0`                             | Proxies appending to `X-Forwarded-For` (usually `1` when hosted)       |
| `CLIENT_IP_HEADER`                            | (empty)                         | Header the proxy sets to the visitor IP (`x-real-ip` on Railway)       |
| `TURNSTILE_SITE_KEY` / `TURNSTILE_SECRET_KEY` | (empty)                         | Cloudflare Turnstile bot check; off when unset                         |
| `ERROR_TRACKING_DSN`                          | (empty)                         | Sentry-protocol DSN (Sentry, GlitchTip, Bugsink); logs only when unset |
| `CONTACT_EMAIL`                               | (empty)                         | Privacy contact shown in the privacy policy                            |

## Monitoring

- **Errors:** set `ERROR_TRACKING_DSN` to a project DSN from Sentry, GlitchTip or
  Bugsink. Server errors (every `error` log line, uncaught exceptions) and
  browser errors (sent via `/api/client-errors`) are reported with the release.
  Reports are scrubbed of query strings, email addresses and tokens, and carry
  no IPs, cookies or user details. Set up alert rules in the tracker.
- **Uptime:** point an uptime monitor (UptimeRobot, Better Stack, Checkly, ...)
  at `/api/health`. It returns 503 when the database is unusable. Stale content
  and an exhausted YouTube quota appear in `warnings` with status 200; alert on
  the keyword `"degraded"` too if you want to hear about those.

## YouTube API compliance

See [docs/YOUTUBE_COMPLIANCE.md](docs/YOUTUBE_COMPLIANCE.md): what YouTube's
policies require and where the app handles each one (30-day data refresh,
Made for Kids, branding, privacy policy and terms).

## CI/CD

- **CI** (`.github/workflows/ci.yml`), on every PR and push to `main`: format
  check, lint, typecheck, tests, build, then a Docker build that boots the
  container and checks `/api/health`.
- **CD** (`.github/workflows/cd.yml`), only after CI passes on a push to `main`:
  publishes `ghcr.io/<owner>/<repo>:latest` and `:<sha>`. Its Railway deploy job
  is **turned off** (the app isn't deployed right now) and only runs when the
  repository variable `DEPLOY_ENABLED` is `true`. Then it deploys with
  `railway up` and waits until `/api/health` reports that commit, using the
  `RAILWAY_TOKEN` secret on the `production` environment (restricted to `main`).
  See [docs/DEPLOY.md](docs/DEPLOY.md).

Run the image with a volume so the database survives restarts:

```sh
docker run -p 8080:8080 -v cleartube-data:/data \
  -e APP_ORIGIN=https://your.domain -e YOUTUBE_API_KEY=... \
  ghcr.io/<owner>/<repo>:latest
```

## Deploying

**Melwroll isn't deployed right now.** It ran on Railway from 29 November to
1 December 2026; that service was shut down and CD's deploy job is off. To host
it again, follow [docs/DEPLOY.md](docs/DEPLOY.md).

### Before deploying

- Set `NODE_ENV=production` (secure cookies, HSTS) and `APP_ORIGIN` to your HTTPS URL.
- Tell the app how to find visitor IPs, so rate limits see real visitors: either
  `CLIENT_IP_HEADER` (a header your proxy sets, e.g. `x-real-ip` on Railway), or
  `TRUST_PROXY_HOPS` (how many `X-Forwarded-For` entries, counted from the right, your
  platform adds after the visitor's address; `2` on Fly.io). This is only safe if the app's port can be reached
  **exclusively through those proxies**: a client that connects directly can write its
  own headers and pick whatever IP it wants to be rate-limited as. If it's wrong, every
  visitor can share one IP, and the sign-up limit blocks everyone.
- Create a Cloudflare Turnstile widget for your domain and set both keys, or sign-up has
  no bot check.
- Set `SMTP_URL`/`MAIL_FROM`, or password resets and lockout notices won't be delivered.

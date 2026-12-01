# Deploying Melwroll to Railway

> **Not currently deployed.** Melwroll ran on Railway at
> `cleartube-production.up.railway.app` from 29 November to 1 December 2026,
> when the Railway account was cancelled. That service, its volume and its data
> are gone. This guide is kept for deploying again.
>
> CD's deploy job is off. To turn it back on after the one-time setup below,
> set the repository variable `DEPLOY_ENABLED` to `true`
> (Settings → Secrets and variables → Actions → Variables). Until then, CD only
> publishes the image to GHCR.
>
> Setting the variable doesn't deploy anything by itself: CD runs only after CI
> passes on a push to `main`. For the first deploy, merge or push a new commit
> to `main`, or re-run the latest CD run on `main` from the Actions tab once the
> variable is set.

One service built from the [`Dockerfile`](../Dockerfile), with a volume at `/data`
for the SQLite database, on Railway's **Hobby plan ($5/month, $5 of usage
included)**. Expected usage is about $2–3/month.

## Spending cap

Set a **hard usage limit of $10** (Railway's minimum) in the workspace's
**Usage** page. When it's reached, Railway takes the app offline instead of
billing more, so the most a month can cost is $10. Railway emails at 75%, 90%
and 100%.

## Only `main` is deployed

Production runs exactly what's on `main`, nothing else.

- **Automatic (normal):** after CI passes on a push to `main`,
  `.github/workflows/cd.yml` uploads that commit with `railway up`, then waits
  until `/api/health` reports that exact commit as `release`. The commit is stamped
  into a git-ignored `.release` file, which `.railwayignore` re-includes in the
  upload (nothing else that's git-ignored, such as `.env`, is uploaded).
- **Enforced:** the repository's `production` environment, which holds the
  `RAILWAY_TOKEN` deploy secret, only allows the `main` branch, so workflows on
  other branches can't read the token.
- **Manual (only if CD is down):** `pnpm deploy:railway`. It refuses unless
  you're on a clean `main` that matches `origin/main`. Never run a bare
  `railway up` from a working copy.

## One-time setup

1. Create a project with an empty service named `cleartube`, and generate a
   Railway domain for it (Settings → Networking).
2. Add a volume to the service mounted at `/data`. This is required: without it
   the database lives inside the container and is wiped on every deploy, while
   the health check still passes. (The Dockerfile has no `VOLUME` instruction,
   because Railway rejects it.)
3. Set the service variables:

   | Variable                                     | Value                   |
   | -------------------------------------------- | ----------------------- |
   | `APP_ORIGIN`                                 | `https://<your-domain>` |
   | `CLIENT_IP_HEADER`                           | `x-real-ip` (see below) |
   | `YOUTUBE_API_KEY`                            | your key                |
   | `ADMIN_EMAILS`                               | your email              |
   | `SMTP_URL`, `MAIL_FROM`                      | your SMTP relay         |
   | `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | optional bot check      |
   | `ERROR_TRACKING_DSN`                         | optional, Sentry-style  |
   | `CONTACT_EMAIL`                              | privacy contact         |

   `NODE_ENV`, `DATABASE_PATH` and the port come from the Dockerfile; Railway
   injects `PORT`.

4. Create a **project token** for the production environment and store it as
   the secret `RAILWAY_TOKEN` on the GitHub `production` environment
   (Settings → Environments → production). On the same environment, add the
   variable `PRODUCTION_URL` = `https://<your-domain>` (no trailing slash).
   Without the token, CD skips the deploy but still shows green; without the
   URL, the deploy runs but the health wait fails after about 10 minutes.

### Client IPs

Railway documents `X-Real-IP` as the visitor's address, but not whether a value
sent by the visitor is overwritten. After the first deploy, check it can't be
spoofed before relying on it: send 25 requests to
`/api/auth/passkey/options`, each with a different made-up `X-Real-IP`. If
Railway overwrites the header, the 21st is rate-limited (429); if none are,
remove `CLIENT_IP_HEADER` (rate limits then fall back to the socket address).

## Volumes and deploys

Railway mounts volumes as `root`; the container starts as root only to hand
`/data` to the `node` user, then drops privileges before the app starts
(`scripts/container-start.sh`). A service with a volume can't run replicas, and
each deploy has a few seconds of downtime while the old container releases the
volume.

## Operations

- Logs: Railway dashboard or `railway logs` (JSON, one line per request).
- Health and release: `curl https://<your-domain>/api/health`.
- Backups: Railway volume backups (service → Volume → Backups).

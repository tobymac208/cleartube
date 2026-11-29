# Deploying ClearTube to Fly.io

One always-on `shared-cpu-1x` machine with 512 MB RAM, plus a 1 GB volume for the
SQLite database: about **$3.85/month**, inside Fly's free $5 monthly allowance
(with a card on file). Configuration is in [`fly.toml`](../fly.toml).

## Only `main` is deployed

Production runs exactly what's on `main`, nothing else. Local and branch work
stays on the dev server until it's merged.

- **Automatic (normal):** after CI passes on a push to `main`,
  `.github/workflows/cd.yml` deploys that commit and checks `/api/health`.
- **Enforced:** the repository's `production` environment, which holds the
  `FLY_API_TOKEN` deploy secret, only allows the `main` branch, so workflows on
  other branches can't read the token. The workflow also checks it's running for
  a push to `main` in this repository.
- **Manual (only if CD is down):** `pnpm deploy:fly`. It refuses unless you're on
  `main`, with no uncommitted changes, exactly matching `origin/main`. Never run a
  bare `fly deploy` from a working copy.

## One-time setup (already done for `cleartube`)

```sh
fly apps create cleartube
fly volumes create cleartube_data --region iad --size 1 --yes
fly secrets set YOUTUBE_API_KEY=... ADMIN_EMAILS=you@example.com
fly tokens create deploy --name github-actions --expiry 8760h   # → FLY_API_TOKEN on the production environment
```

The first release then goes out through CD once `fly.toml` is on `main`.

## Secrets

Set with `fly secrets set NAME=value` (never commit them). Non-secret settings are
in `fly.toml` under `[env]`.

| Secret                                       | Needed for                                      |
| -------------------------------------------- | ----------------------------------------------- |
| `YOUTUBE_API_KEY`                            | Real Shorts (without it, demo content)          |
| `ADMIN_EMAILS`                               | Access to `/admin` (verified accounts only)     |
| `SMTP_URL`, `MAIL_FROM`                      | Verification, password-reset and lockout emails |
| `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | Bot check on sign-up and forgot password        |

Without `SMTP_URL`, emails are dropped in production (only their subject is
logged), so nobody can verify or reset. Without Turnstile, sign-up has no bot check.

## Custom domain

```sh
fly certs add cleartube.example.com
```

Then point DNS at the app as instructed, and set `APP_ORIGIN` in `fly.toml` to the
new HTTPS URL. Passkeys are bound to the hostname, so passkeys created on
`cleartube.fly.dev` won't work on the new domain. The Turnstile widget needs the
new hostname added too.

## Operations

- Logs: `fly logs` (structured JSON, one line per request).
- Shell: `fly ssh console`.
- Backups: Fly snapshots the volume daily and keeps 5 days (first 10 GB free).
  List them with `fly volumes snapshots list <volume-id>`; restore by creating a
  new volume from a snapshot (`fly volumes create cleartube_data --snapshot-id <id>`).

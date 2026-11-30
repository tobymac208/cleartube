# Melwroll: notes for Claude

Short-form video that's good for you: Shorts from YouTube about the topics a
person picks, filtered for wellbeing, with a daily limit of 50–100 reels.
Formerly **ClearTube** (renamed for YouTube's branding rules). Read
[README.md](README.md) for the overview and [docs/PHASES.md](docs/PHASES.md) for
what's done and what's next.

## Layout and commands

pnpm monorepo: `apps/server` (Hono + `node:sqlite`), `apps/web` (React + Vite),
`packages/shared` (Zod schemas, topics, wellbeing filter), `apps/e2e`
(Playwright against the production build).

Requires Node 26 and pnpm 12. In a cloud session whose setup script hasn't run,
install Node with `. /opt/nvm/nvm.sh && nvm install 26` and put
`/opt/nvm/versions/node/v26.*/bin` first on `PATH`.

Before pushing, run all of: `pnpm format`, `pnpm lint`, `pnpm typecheck`,
`pnpm test`. For UI, routing or server-startup changes, also `pnpm build` and
the e2e suite (`pnpm e2e`). If the pinned Playwright can't find its browser,
run it with a throwaway config that sets
`use.launchOptions.executablePath` to the preinstalled Chromium.

## Rules that matter

- **Never edit a shipped migration** in `apps/server/src/db.ts`: add a new one.
- **Every phase change needs tests** that pin it down (see each phase's exit
  criteria), and `docs/PHASES.md` updated in the same PR.
- **YouTube API policies** ([docs/YOUTUBE_COMPLIANCE.md](docs/YOUTUBE_COMPLIANCE.md)):
  no metrics derived from API data (e.g. no like/view ratios); stored video data
  refreshed or deleted within 30 days; skip Made for Kids videos; keep the
  "Developed with YouTube" attribution and the 200×200 px player minimum; never
  put "YouTube", "YT" or "-Tube" in the app's name.
- **Privacy:** logs and error reports never contain emails, query strings
  (emailed links carry tokens), passwords or request bodies. Error reports go
  through `scrub()` in `apps/server/src/errors.ts`.
- **User-facing name is Melwroll.** Internal names keep `cleartube` on purpose
  and must not be renamed without a migration plan: the `cleartube.db` file,
  the `cleartube-data` Docker volume, the Railway service `cleartube`, the
  `@cleartube/*` packages, the GitHub repo, and the passkey user handle
  `cleartube-user-<id>`.
- Password rules follow NIST SP 800-63B (see the Phase 2 notes); don't add
  composition rules.

## Deploying

Production is Railway: https://cleartube-production.up.railway.app (see
[docs/DEPLOY.md](docs/DEPLOY.md)). Merging to `main` deploys automatically: CI,
then CD runs `railway up --service cleartube` and waits for `/api/health` to
report the new commit. The SQLite database lives on a Railway Volume at `/data`.
The Dockerfile must not contain `VOLUME` (Railway rejects it). Fly.io is no
longer used.

## Pull requests

Work on a branch and open a PR to `main`; the owner merges. CodeRabbit reviews
every PR: check each finding against the code, fix what's real, reply on the
thread, and leave security threads for the owner to resolve. In shallow cloud
clones, a pushed branch may need its fetch refspec added before git sees it as
tracking the remote.

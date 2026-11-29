import { DatabaseSync } from "node:sqlite";

/**
 * Migrations run in order, once each. Never edit a migration that has shipped:
 * add a new one. The index of the last applied migration is kept in
 * PRAGMA user_version.
 */
const MIGRATIONS: string[] = [
  `
  CREATE TABLE users (
    id INTEGER PRIMARY KEY,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    display_name TEXT NOT NULL,
    timezone TEXT NOT NULL DEFAULT 'UTC',
    daily_limit INTEGER NOT NULL DEFAULT 50,
    pending_daily_limit INTEGER,
    pending_effective_day TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );

  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX sessions_user ON sessions(user_id);

  CREATE TABLE user_topics (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    topic_id TEXT NOT NULL,
    weight REAL NOT NULL DEFAULT 1.0,
    PRIMARY KEY (user_id, topic_id)
  );

  CREATE TABLE videos (
    id TEXT PRIMARY KEY,
    topic_id TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    tags TEXT NOT NULL DEFAULT '[]',
    category_id TEXT,
    channel_title TEXT NOT NULL,
    thumbnail_url TEXT NOT NULL,
    duration_seconds INTEGER,
    published_at TEXT,
    demo INTEGER NOT NULL DEFAULT 0,
    fetched_at INTEGER NOT NULL
  );
  CREATE INDEX videos_topic ON videos(topic_id, fetched_at DESC);

  CREATE TABLE topic_fetches (
    topic_id TEXT PRIMARY KEY,
    fetched_at INTEGER NOT NULL,
    fetch_count INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE views (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    video_id TEXT NOT NULL,
    topic_id TEXT NOT NULL,
    day TEXT NOT NULL,
    viewed_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, video_id)
  );
  CREATE INDEX views_user_day ON views(user_id, day);

  CREATE TABLE feedback (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    video_id TEXT NOT NULL,
    value INTEGER NOT NULL CHECK (value IN (-1, 1)),
    created_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, video_id)
  );
  `,
  // 2: account recovery & verification (Phase 7)
  `
  ALTER TABLE users ADD COLUMN email_verified_at TEXT;

  CREATE TABLE email_tokens (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    purpose TEXT NOT NULL CHECK (purpose IN ('verify_email', 'reset_password', 'change_email')),
    new_email TEXT,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    used_at INTEGER
  );
  CREATE INDEX email_tokens_user ON email_tokens(user_id, purpose);
  `,
  // 3: wellbeing & transparency (Phase 8)
  `
  ALTER TABLE users ADD COLUMN quiet_start TEXT;
  ALTER TABLE users ADD COLUMN quiet_end TEXT;
  ALTER TABLE users ADD COLUMN break_every INTEGER NOT NULL DEFAULT 15;
  ALTER TABLE users ADD COLUMN blocked_words TEXT NOT NULL DEFAULT '[]';

  CREATE TABLE reports (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    video_id TEXT NOT NULL,
    reason TEXT NOT NULL,
    note TEXT,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, video_id)
  );
  CREATE INDEX reports_video ON reports(video_id);
  `,
  // 4: operations & moderation (Phase 9)
  `
  CREATE TABLE video_moderation (
    video_id TEXT PRIMARY KEY,
    status TEXT NOT NULL CHECK (status IN ('removed', 'allowed')),
    decided_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    decided_at INTEGER NOT NULL
  );

  CREATE TABLE filter_terms (
    term TEXT PRIMARY KEY,
    added_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE youtube_quota (
    day TEXT PRIMARY KEY,
    units INTEGER NOT NULL
  );
  `,
  // 5: passkeys (Phase 9)
  `
  CREATE TABLE passkeys (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    public_key BLOB NOT NULL,
    counter INTEGER NOT NULL,
    transports TEXT NOT NULL DEFAULT '[]',
    name TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    last_used_at INTEGER
  );
  CREATE INDEX passkeys_user ON passkeys(user_id);

  CREATE TABLE webauthn_challenges (
    id TEXT PRIMARY KEY,
    user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    challenge TEXT NOT NULL,
    purpose TEXT NOT NULL CHECK (purpose IN ('register', 'login')),
    expires_at INTEGER NOT NULL
  );
  `,
  // 6: brute-force and bot protection
  `
  CREATE TABLE rate_limits (
    key TEXT PRIMARY KEY,
    window_start INTEGER NOT NULL,
    count INTEGER NOT NULL
  );

  CREATE TABLE login_failures (
    email TEXT PRIMARY KEY,
    failures INTEGER NOT NULL,
    locked_until INTEGER NOT NULL DEFAULT 0,
    last_failed_at INTEGER NOT NULL,
    notified_at INTEGER
  );
  `,
  // 7: personalisation signals (Phase 6)
  `
  ALTER TABLE videos ADD COLUMN channel_id TEXT;
  ALTER TABLE videos ADD COLUMN view_count INTEGER;
  ALTER TABLE videos ADD COLUMN like_count INTEGER;
  CREATE INDEX feedback_video ON feedback(video_id);
  `,
  // 8: YouTube API policy compliance (Phase 9). Counts aren't used any more;
  // refreshed_at tracks the 30-day refresh-or-delete rule for API data.
  `
  ALTER TABLE videos DROP COLUMN view_count;
  ALTER TABLE videos DROP COLUMN like_count;
  ALTER TABLE videos ADD COLUMN refreshed_at INTEGER;
  UPDATE videos SET refreshed_at = fetched_at;
  CREATE INDEX videos_refreshed ON videos(refreshed_at) WHERE demo = 0;
  ALTER TABLE users ADD COLUMN terms_accepted_at TEXT;
  `,
];

export type Db = DatabaseSync;

export function openDb(path: string): Db {
  const db = new DatabaseSync(path);
  db.exec("PRAGMA foreign_keys = ON;");
  if (path !== ":memory:") db.exec("PRAGMA journal_mode = WAL;");
  migrate(db);
  return db;
}

function migrate(db: Db): void {
  const row = db.prepare("PRAGMA user_version").get() as { user_version: number };
  for (let v = row.user_version; v < MIGRATIONS.length; v++) {
    transaction(db, () => {
      db.exec(MIGRATIONS[v]!);
      db.exec(`PRAGMA user_version = ${v + 1}`);
    });
  }
}

export function transaction<T>(db: Db, fn: () => T): T {
  db.exec("BEGIN");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

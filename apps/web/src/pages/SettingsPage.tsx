import { DAILY_LIMIT_MAX, DAILY_LIMIT_MIN, type TopicId } from "@cleartube/shared";
import { useMemo, useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import { api } from "../api";
import { useAuth } from "../auth";
import { TopicPicker } from "../components/TopicPicker";

function useSaver() {
  const [state, setState] = useState<{
    busy: boolean;
    message: string | null;
    error: string | null;
  }>({ busy: false, message: null, error: null });
  async function run(fn: () => Promise<void>, success: string) {
    setState({ busy: true, message: null, error: null });
    try {
      await fn();
      setState({ busy: false, message: success, error: null });
    } catch (err) {
      setState({
        busy: false,
        message: null,
        error: err instanceof Error ? err.message : "Failed",
      });
    }
  }
  return { ...state, run };
}

function Status({ message, error }: { message: string | null; error: string | null }) {
  if (error)
    return (
      <p role="alert" className="error small">
        {error}
      </p>
    );
  if (message)
    return (
      <p role="status" className="success small">
        {message}
      </p>
    );
  return null;
}

export function SettingsPage() {
  const { user } = useAuth();
  if (!user) return null;
  return (
    <section className="narrow settings">
      <h1>Settings</h1>
      <InterestsSection initial={user.topics} />
      <LimitSection />
      <ProfileSection />
      <DangerSection />
    </section>
  );
}

function InterestsSection({ initial }: { initial: TopicId[] }) {
  const { setUser } = useAuth();
  const [selected, setSelected] = useState(initial);
  const saver = useSaver();
  return (
    <div className="card">
      <h2>Interests</h2>
      <TopicPicker selected={selected} onChange={setSelected} />
      <button
        type="button"
        disabled={saver.busy || selected.length === 0}
        onClick={() =>
          void saver.run(
            async () => setUser(await api.setInterests({ topics: selected })),
            "Interests saved.",
          )
        }
      >
        Save interests
      </button>
      <Status {...saver} />
    </div>
  );
}

function LimitSection() {
  const { user, setUser } = useAuth();
  const [limit, setLimit] = useState(user!.pendingDailyLimit ?? user!.dailyLimit);
  const saver = useSaver();
  const current = user!.dailyLimit;

  return (
    <div className="card">
      <h2>Daily limit</h2>
      <p className="muted small">
        How many reels you can watch per day ({DAILY_LIMIT_MIN}–{DAILY_LIMIT_MAX}). Lowering it
        applies right away. Raising it applies from tomorrow, so it&apos;s a decision you make with
        a clear head, not mid-scroll.
      </p>
      <label className="range">
        <span>
          <strong>{limit}</strong> reels per day
        </span>
        <input
          type="range"
          min={DAILY_LIMIT_MIN}
          max={DAILY_LIMIT_MAX}
          step={5}
          value={limit}
          onChange={(e) => setLimit(Number(e.target.value))}
        />
      </label>
      {user!.pendingDailyLimit !== null && (
        <p className="muted small">
          Today: {current}. From tomorrow: {user!.pendingDailyLimit}.
        </p>
      )}
      <button
        type="button"
        disabled={saver.busy}
        onClick={() =>
          void saver.run(
            async () => {
              const u = await api.updateSettings({ dailyLimit: limit });
              setUser(u);
            },
            limit > current
              ? `Your new limit of ${limit} starts tomorrow.`
              : "Daily limit updated.",
          )
        }
      >
        Save limit
      </button>
      <Status {...saver} />
    </div>
  );
}

function ProfileSection() {
  const { user, setUser } = useAuth();
  const saver = useSaver();
  const zones = useMemo(() => {
    const all = Intl.supportedValuesOf("timeZone");
    return all.includes(user!.timezone) ? all : [user!.timezone, ...all];
  }, [user]);

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    void saver.run(async () => {
      setUser(
        await api.updateSettings({
          displayName: String(form.get("displayName")),
          timezone: String(form.get("timezone")),
        }),
      );
    }, "Profile saved.");
  }

  return (
    <form className="card" onSubmit={onSubmit}>
      <h2>Profile</h2>
      <label>
        Name
        <input name="displayName" defaultValue={user!.displayName} maxLength={50} required />
      </label>
      <label>
        Email
        <input value={user!.email} disabled readOnly />
      </label>
      <label>
        Time zone <span className="muted small">(your daily limit resets at local midnight)</span>
        <select name="timezone" defaultValue={user!.timezone}>
          {zones.map((z) => (
            <option key={z} value={z}>
              {z}
            </option>
          ))}
        </select>
      </label>
      <button type="submit" disabled={saver.busy}>
        Save profile
      </button>
      <Status {...saver} />
    </form>
  );
}

function DangerSection() {
  const { setUser } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const saver = useSaver();

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const password = String(new FormData(e.currentTarget).get("password"));
    void saver.run(async () => {
      await api.deleteAccount(password);
      setUser(null);
      navigate("/register", { replace: true });
    }, "Account deleted.");
  }

  return (
    <div className="card danger">
      <h2>Delete account</h2>
      <p className="muted small">
        Permanently deletes your account, interests and watch history. This can&apos;t be undone.
      </p>
      {open ? (
        <form onSubmit={onSubmit}>
          <label>
            Confirm your password
            <input name="password" type="password" autoComplete="current-password" required />
          </label>
          <div className="row">
            <button type="submit" className="danger-button" disabled={saver.busy}>
              Delete my account
            </button>
            <button type="button" onClick={() => setOpen(false)}>
              Cancel
            </button>
          </div>
          <Status {...saver} />
        </form>
      ) : (
        <button type="button" className="danger-button" onClick={() => setOpen(true)}>
          Delete account…
        </button>
      )}
    </div>
  );
}

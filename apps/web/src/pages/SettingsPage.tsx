import {
  BREAK_EVERY_OPTIONS,
  blockedWordsSchema,
  MAX_BLOCKED_WORDS,
  type Passkey,
  changeEmailSchema,
  changePasswordSchema,
  passwordContextProblem,
  DAILY_LIMIT_MAX,
  DAILY_LIMIT_MIN,
  type TopicId,
} from "@cleartube/shared";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import { Field } from "../components/Field";
import { api } from "../api";
import { useAuth } from "../auth";
import { TopicPicker } from "../components/TopicPicker";
import { addPasskey, passkeyErrorMessage, passkeysSupported } from "../passkeys";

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
      <WellbeingSection />
      <BlockedWordsSection />
      <ProfileSection />
      <EmailSection />
      <PasswordSection />
      <PasskeysSection />
      <SessionsSection />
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

function WellbeingSection() {
  const { user, setUser } = useAuth();
  const saver = useSaver();
  const [quietOn, setQuietOn] = useState(user!.quietHours !== null);
  const [start, setStart] = useState(user!.quietHours?.start ?? "22:00");
  const [end, setEnd] = useState(user!.quietHours?.end ?? "07:00");
  const [breakEvery, setBreakEvery] = useState(user!.breakEvery);

  return (
    <div className="card">
      <h2>Wellbeing</h2>
      <label className="radio">
        <input type="checkbox" checked={quietOn} onChange={(e) => setQuietOn(e.target.checked)} />
        Quiet hours: close the feed overnight or during focus time
      </label>
      {quietOn && (
        <div className="row">
          <label>
            From
            <input type="time" value={start} onChange={(e) => setStart(e.target.value)} />
          </label>
          <label>
            Until
            <input type="time" value={end} onChange={(e) => setEnd(e.target.value)} />
          </label>
        </div>
      )}
      <label>
        Suggest a break
        <select value={breakEvery} onChange={(e) => setBreakEvery(Number(e.target.value))}>
          {BREAK_EVERY_OPTIONS.map((n) => (
            <option key={n} value={n}>
              {n === 0 ? "Never" : `Every ${n} reels`}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        disabled={saver.busy || (quietOn && start === end)}
        onClick={() =>
          void saver.run(async () => {
            setUser(
              await api.updateSettings({
                quietHours: quietOn ? { start, end } : null,
                breakEvery: breakEvery as (typeof BREAK_EVERY_OPTIONS)[number],
              }),
            );
          }, "Wellbeing settings saved.")
        }
      >
        Save wellbeing settings
      </button>
      <Status {...saver} />
    </div>
  );
}

function BlockedWordsSection() {
  const { user, setUser } = useAuth();
  const saver = useSaver();
  const [error, setError] = useState<string | null>(null);
  const words = user!.blockedWords;

  function save(next: string[], message: string) {
    const parsed = blockedWordsSchema.safeParse(next);
    if (!parsed.success) {
      setError(parsed.error.issues[0]!.message);
      return;
    }
    setError(null);
    void saver.run(
      async () => setUser(await api.updateSettings({ blockedWords: parsed.data })),
      message,
    );
  }

  function onAdd(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const word = String(new FormData(form).get("word")).trim().toLowerCase();
    if (!word) return;
    if (words.includes(word)) {
      setError(`“${word}” is already blocked`);
      return;
    }
    save([...words, word], `Blocked “${word}”.`);
    form.reset();
  }

  return (
    <div className="card">
      <h2>Blocked words</h2>
      <p className="muted small">
        Reels mentioning these words never reach your feed, on top of ClearTube&apos;s own filter.
        Whole words only, up to {MAX_BLOCKED_WORDS}.
      </p>
      {words.length > 0 && (
        <ul className="chips" aria-label="Blocked words">
          {words.map((w) => (
            <li key={w} className="chip">
              {w}
              <button
                type="button"
                aria-label={`Unblock ${w}`}
                disabled={saver.busy}
                onClick={() =>
                  save(
                    words.filter((x) => x !== w),
                    `Unblocked “${w}”.`,
                  )
                }
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <form className="inline-form" onSubmit={onAdd}>
        <label className="visually-hidden" htmlFor="block-word">
          Word to block
        </label>
        <input id="block-word" name="word" placeholder="e.g. crypto" maxLength={40} />
        <button type="submit" disabled={saver.busy || words.length >= MAX_BLOCKED_WORDS}>
          Block
        </button>
      </form>
      {error && (
        <p role="alert" className="error small">
          {error}
        </p>
      )}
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

/** Map zod issues to { fieldName: firstMessage }. */
function fieldErrors(issues: { path: PropertyKey[]; message: string }[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of issues) out[String(issue.path[0])] ??= issue.message;
  return out;
}

function EmailSection() {
  const { user, setUser } = useAuth();
  const saver = useSaver();
  const [errors, setErrors] = useState<Record<string, string>>({});

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const parsed = changeEmailSchema.safeParse({
      newEmail: String(data.get("newEmail")),
      password: String(data.get("emailPassword")),
    });
    if (!parsed.success) {
      const errs = fieldErrors(parsed.error.issues);
      setErrors({ newEmail: errs.newEmail ?? "", emailPassword: errs.password ?? "" });
      return;
    }
    setErrors({});
    void saver.run(async () => {
      setUser(await api.changeEmail(parsed.data));
      form.reset();
    }, `We sent a confirmation link to ${parsed.data.newEmail}.`);
  }

  return (
    <div className="card">
      <h2>Email</h2>
      <p>
        {user!.email}{" "}
        <span className={`badge ${user!.emailVerified ? "subtle" : ""}`}>
          {user!.emailVerified ? "Confirmed" : "Not confirmed"}
        </span>
      </p>
      {user!.pendingEmail && (
        <p className="muted small">
          Waiting for <strong>{user!.pendingEmail}</strong> to be confirmed from its inbox.{" "}
          <button
            type="button"
            className="link-button"
            disabled={saver.busy}
            onClick={() =>
              void saver.run(
                async () => setUser(await api.cancelEmailChange()),
                "Email change cancelled.",
              )
            }
          >
            Cancel
          </button>
        </p>
      )}
      <form onSubmit={onSubmit} noValidate className="stack">
        <Field
          name="newEmail"
          label="New email"
          type="email"
          autoComplete="email"
          error={errors.newEmail || undefined}
        />
        <Field
          name="emailPassword"
          label="Current password"
          type="password"
          autoComplete="current-password"
          error={errors.emailPassword || undefined}
        />
        <button type="submit" disabled={saver.busy}>
          Change email
        </button>
      </form>
      <Status {...saver} />
    </div>
  );
}

function PasswordSection() {
  const { user } = useAuth();
  const saver = useSaver();
  const [errors, setErrors] = useState<Record<string, string>>({});

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const input = {
      currentPassword: String(data.get("currentPassword")),
      newPassword: String(data.get("newPassword")),
    };
    const parsed = changePasswordSchema.safeParse(input);
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error.issues));
      return;
    }
    const contextual = passwordContextProblem(input.newPassword, user ?? {});
    if (contextual) {
      setErrors({ newPassword: contextual });
      return;
    }
    if (input.newPassword !== String(data.get("confirmPassword"))) {
      setErrors({ confirmPassword: "Passwords don't match" });
      return;
    }
    setErrors({});
    void saver.run(async () => {
      await api.changePassword(parsed.data);
      form.reset();
    }, "Password changed. Other devices have been signed out.");
  }

  return (
    <form className="card" onSubmit={onSubmit} noValidate>
      <h2>Password</h2>
      <Field
        name="currentPassword"
        label="Current password"
        type="password"
        autoComplete="current-password"
        error={errors.currentPassword}
      />
      <Field
        name="newPassword"
        label="New password"
        type="password"
        autoComplete="new-password"
        hint="At least 15 characters. A few random words work well, like “violet kettle orbit drum”."
        error={errors.newPassword}
      />
      <Field
        name="confirmPassword"
        label="Confirm new password"
        type="password"
        autoComplete="new-password"
        error={errors.confirmPassword}
      />
      <button type="submit" disabled={saver.busy}>
        Change password
      </button>
      <Status {...saver} />
    </form>
  );
}

function PasskeysSection() {
  const [passkeys, setPasskeys] = useState<Passkey[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    api.passkeys.list().then(setPasskeys, () => setPasskeys([]));
  }, []);

  async function onAdd() {
    setBusy(true);
    setMessage(null);
    try {
      const added = await addPasskey(guessDeviceName());
      setPasskeys((p) => [...(p ?? []), added]);
      setMessage({ ok: true, text: "Passkey added. You can now sign in without your password." });
    } catch (err) {
      setMessage({ ok: false, text: passkeyErrorMessage(err) });
    } finally {
      setBusy(false);
    }
  }

  async function onRemove(id: string) {
    setBusy(true);
    try {
      await api.passkeys.remove(id);
      setPasskeys((p) => (p ?? []).filter((k) => k.id !== id));
      setMessage({ ok: true, text: "Passkey removed." });
    } catch (err) {
      setMessage({ ok: false, text: err instanceof Error ? err.message : "Couldn't remove it" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card">
      <h2>Passkeys</h2>
      <p className="muted small">
        Sign in with Face ID, Touch ID, Windows Hello or a security key instead of your password.
        Your password keeps working too.
      </p>
      {passkeys && passkeys.length > 0 && (
        <ul className="passkey-list">
          {passkeys.map((k) => (
            <li key={k.id}>
              <span>
                🔑 {k.name}
                <span className="muted small">
                  {" "}
                  · added {new Date(k.createdAt).toLocaleDateString()}
                  {k.lastUsedAt && `, last used ${new Date(k.lastUsedAt).toLocaleDateString()}`}
                </span>
              </span>
              <button
                type="button"
                className="link-button"
                disabled={busy}
                aria-label={`Remove passkey ${k.name}`}
                onClick={() => void onRemove(k.id)}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      {passkeysSupported() ? (
        <button type="button" disabled={busy} onClick={() => void onAdd()}>
          Add a passkey
        </button>
      ) : (
        <p className="muted small">This browser doesn&apos;t support passkeys.</p>
      )}
      {message && (
        <p
          role={message.ok ? "status" : "alert"}
          className={`small ${message.ok ? "success" : "error"}`}
        >
          {message.text}
        </p>
      )}
    </div>
  );
}

/** A friendly default name like "Mac" or "Android phone" from the user agent. */
function guessDeviceName(): string {
  const ua = navigator.userAgent;
  if (/iPhone|iPad/.test(ua)) return "iPhone or iPad";
  if (/Android/.test(ua)) return "Android device";
  if (/Mac/.test(ua)) return "Mac";
  if (/Windows/.test(ua)) return "Windows PC";
  if (/Linux/.test(ua)) return "Linux computer";
  return "Passkey";
}

function SessionsSection() {
  const { setUser } = useAuth();
  const navigate = useNavigate();
  const saver = useSaver();
  return (
    <div className="card">
      <h2>Devices</h2>
      <p className="muted small">
        Signed in somewhere you shouldn&apos;t be? This signs you out on every device, including
        this one.
      </p>
      <button
        type="button"
        disabled={saver.busy}
        onClick={() =>
          void saver.run(async () => {
            await api.logoutAll();
            setUser(null);
            void navigate("/login", {
              replace: true,
              state: { notice: "Signed out on all devices." },
            });
          }, "Signed out everywhere.")
        }
      >
        Sign out everywhere
      </button>
      <Status {...saver} />
    </div>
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
        Permanently deletes your account, interests and watch history. This can&apos;t be undone. It
        doesn&apos;t affect anything stored by YouTube or Google: manage that in your YouTube or
        Google account.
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

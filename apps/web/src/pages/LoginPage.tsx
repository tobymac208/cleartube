import { useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { useAuth } from "../auth";
import { Logo } from "../components/Layout";
import { LegalFooter } from "../components/LegalFooter";
import { passkeyErrorMessage, passkeysSupported } from "../passkeys";

export function LoginPage() {
  const { login, loginWithPasskey } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [error, setError] = useState<string | null>(null);
  const notice = (location.state as { notice?: string } | null)?.notice;
  const [busy, setBusy] = useState(false);

  function afterSignIn() {
    const from = (location.state as { from?: string } | null)?.from;
    navigate(from && from !== "/login" ? from : "/feed", { replace: true });
  }

  async function onPasskey() {
    setBusy(true);
    setError(null);
    try {
      await loginWithPasskey();
      afterSignIn();
    } catch (err) {
      setError(passkeyErrorMessage(err));
      setBusy(false);
    }
  }

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    try {
      await login({ email: String(form.get("email")), password: String(form.get("password")) });
      afterSignIn();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign in failed");
      setBusy(false);
    }
  }

  return (
    <main className="auth-page">
      <form className="card auth-card" onSubmit={(e) => void onSubmit(e)} noValidate>
        <Logo />
        <h1>Welcome back</h1>
        {notice && (
          <p role="status" className="success small">
            {notice}
          </p>
        )}
        <label>
          Email
          <input name="email" type="email" autoComplete="email" required autoFocus />
        </label>
        <label>
          Password
          <input name="password" type="password" autoComplete="current-password" required />
        </label>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <button type="submit" className="primary" disabled={busy}>
          {busy ? "Signing in…" : "Sign in"}
        </button>
        {passkeysSupported() && (
          <button type="button" disabled={busy} onClick={() => void onPasskey()}>
            🔑 Sign in with a passkey
          </button>
        )}
        <p className="muted small">
          <Link to="/forgot-password">Forgot your password?</Link>
        </p>
        <p className="muted small">
          New here? <Link to="/register">Create an account</Link>
        </p>
      </form>
      <LegalFooter />
    </main>
  );
}

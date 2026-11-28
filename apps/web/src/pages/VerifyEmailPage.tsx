import { useState } from "react";
import { Link } from "react-router";
import { api } from "../api";
import { useAuth } from "../auth";
import { Logo } from "../components/Layout";
import { useLinkToken } from "../useLinkToken";

/**
 * Confirms an email address from an emailed link. Confirmation needs a click
 * rather than happening on page load, so email security scanners that open
 * links can't use them up.
 */
export function VerifyEmailPage() {
  const token = useLinkToken();
  const { user, setUser } = useAuth();
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">("idle");
  const [error, setError] = useState<string | null>(null);
  const [confirmedEmail, setConfirmedEmail] = useState<string | null>(null);

  async function confirm() {
    if (!token) return;
    setState("busy");
    try {
      const confirmed = await api.confirmEmail(token);
      setConfirmedEmail(confirmed.email);
      // Only update the session's user if this browser is signed in as them.
      if (user && user.id === confirmed.id) setUser(confirmed);
      setState("done");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't confirm");
      setState("error");
    }
  }

  return (
    <main className="auth-page">
      <div className="card auth-card">
        <Logo />
        {!token ? (
          <>
            <h1>Link not valid</h1>
            <p className="muted">This confirmation link is incomplete.</p>
          </>
        ) : state === "done" ? (
          <>
            <h1>Email confirmed</h1>
            <p role="status">
              <strong>{confirmedEmail}</strong> is confirmed for your account.
            </p>
            <Link to={user ? "/feed" : "/login"}>{user ? "Go to your feed" : "Sign in"}</Link>
          </>
        ) : (
          <>
            <h1>Confirm your email</h1>
            <p className="muted small">Press the button to confirm this address for ClearTube.</p>
            {state === "error" && (
              <p role="alert" className="error">
                {error}
              </p>
            )}
            <button
              type="button"
              className="primary"
              disabled={state === "busy"}
              onClick={() => void confirm()}
            >
              {state === "busy" ? "Confirming…" : "Confirm email"}
            </button>
          </>
        )}
      </div>
    </main>
  );
}

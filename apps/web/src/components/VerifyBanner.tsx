import { useState } from "react";
import { api } from "../api";
import { useAuth } from "../auth";

/** A quiet reminder to confirm the account's email, which is what makes recovery possible. */
export function VerifyBanner() {
  const { user } = useAuth();
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!user || user.emailVerified) return null;

  async function resend() {
    setBusy(true);
    try {
      await api.resendVerification();
      setMessage(`Sent. Check ${user!.email}.`);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Couldn't send");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="banner" role="region" aria-label="Email verification">
      <span>
        Please confirm your email so you can recover your account if you forget your password.
      </span>
      {/* The button stays available after an error so the person can retry. */}
      <button type="button" className="link-button" disabled={busy} onClick={() => void resend()}>
        Resend link
      </button>
      {message && (
        <span role="status" className="small">
          {message}
        </span>
      )}
    </div>
  );
}

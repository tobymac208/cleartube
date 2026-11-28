import { forgotPasswordSchema } from "@cleartube/shared";
import { useState, type FormEvent } from "react";
import { Link } from "react-router";
import { api } from "../api";
import { Field } from "../components/Field";
import { Logo } from "../components/Layout";

export function ForgotPasswordPage() {
  const [sentMessage, setSentMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const parsed = forgotPasswordSchema.safeParse({
      email: String(new FormData(e.currentTarget).get("email")),
    });
    if (!parsed.success) {
      setError("Enter a valid email address");
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      setSentMessage((await api.forgotPassword(parsed.data.email)).message);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-page">
      <form className="card auth-card" onSubmit={(e) => void onSubmit(e)} noValidate>
        <Logo />
        <h1>Reset your password</h1>
        {sentMessage ? (
          <>
            <p role="status">{sentMessage}</p>
            <p className="muted small">
              The link expires in an hour. Check your spam folder if it doesn&apos;t arrive.
            </p>
          </>
        ) : (
          <>
            <p className="muted small">
              Enter the email you signed up with and we&apos;ll send you a link to choose a new
              password.
            </p>
            <Field name="email" label="Email" type="email" autoComplete="email" error={error} />
            <button type="submit" className="primary" disabled={busy}>
              {busy ? "Sending…" : "Send reset link"}
            </button>
          </>
        )}
        <p className="muted small">
          <Link to="/login">Back to sign in</Link>
        </p>
      </form>
    </main>
  );
}

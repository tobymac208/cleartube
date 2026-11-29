import { passwordContextProblem, passwordSchema } from "@cleartube/shared";
import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import { api } from "../api";
import { useAuth } from "../auth";
import { Field } from "../components/Field";
import { Logo } from "../components/Layout";
import { useLinkToken } from "../useLinkToken";

export function ResetPasswordPage() {
  const token = useLinkToken();
  const navigate = useNavigate();
  const { setUser } = useAuth();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  if (!token) {
    return (
      <main className="auth-page">
        <div className="card auth-card">
          <Logo />
          <h1>Link not valid</h1>
          <p className="muted">This reset link is incomplete. Please request a new one.</p>
          <Link to="/forgot-password">Request a new link</Link>
        </div>
      </main>
    );
  }

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const password = String(form.get("password"));
    const parsed = passwordSchema.safeParse(password);
    const problem = parsed.success
      ? passwordContextProblem(password)
      : parsed.error.issues[0]!.message;
    if (problem) {
      setErrors({ password: problem });
      return;
    }
    if (password !== String(form.get("confirm"))) {
      setErrors({ confirm: "Passwords don't match" });
      return;
    }
    setBusy(true);
    setErrors({});
    try {
      await api.resetPassword({ token: token!, password });
      setUser(null); // every session was signed out, including this browser's
      void navigate("/login", {
        replace: true,
        state: { notice: "Password updated. Sign in with your new password." },
      });
    } catch (err) {
      setErrors({ form: err instanceof Error ? err.message : "Reset failed" });
      setBusy(false);
    }
  }

  return (
    <main className="auth-page">
      <form className="card auth-card" onSubmit={(e) => void onSubmit(e)} noValidate>
        <Logo />
        <h1>Choose a new password</h1>
        <p className="muted small">You&apos;ll be signed out on all devices.</p>
        <Field
          name="password"
          label="New password"
          type="password"
          autoComplete="new-password"
          hint="At least 15 characters. A few random words work well, like “violet kettle orbit drum”."
          error={errors.password}
        />
        <Field
          name="confirm"
          label="Confirm new password"
          type="password"
          autoComplete="new-password"
          error={errors.confirm}
        />
        {errors.form && (
          <p role="alert" className="error">
            {errors.form} <Link to="/forgot-password">Request a new link</Link>
          </p>
        )}
        <button type="submit" className="primary" disabled={busy}>
          {busy ? "Saving…" : "Set new password"}
        </button>
      </form>
    </main>
  );
}

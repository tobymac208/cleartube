import { registerSchema } from "@cleartube/shared";
import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import { useAuth } from "../auth";
import { Field } from "../components/Field";
import { Logo } from "../components/Layout";

export function RegisterPage() {
  const { register } = useAuth();
  const navigate = useNavigate();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const input = {
      displayName: String(form.get("displayName")),
      email: String(form.get("email")),
      password: String(form.get("password")),
    };
    // Validate with the same schema the server uses, for instant feedback.
    const parsed = registerSchema.safeParse(input);
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const issue of parsed.error.issues) next[String(issue.path[0])] ??= issue.message;
      setErrors(next);
      return;
    }
    setBusy(true);
    setErrors({});
    try {
      await register(input);
      navigate("/onboarding", { replace: true });
    } catch (err) {
      setErrors({ form: err instanceof Error ? err.message : "Sign up failed" });
      setBusy(false);
    }
  }

  return (
    <main className="auth-page">
      <form className="card auth-card" onSubmit={(e) => void onSubmit(e)} noValidate>
        <Logo />
        <h1>Create your account</h1>
        <p className="muted small">
          Short videos about what you care about. No outrage, no doomscrolling, and a daily limit.
        </p>
        <Field name="displayName" label="Name" autoComplete="nickname" error={errors.displayName} />
        <Field name="email" label="Email" type="email" autoComplete="email" error={errors.email} />
        <Field
          name="password"
          label="Password"
          type="password"
          autoComplete="new-password"
          hint="At least 10 characters. A short phrase works well."
          error={errors.password}
        />
        {errors.form && (
          <p role="alert" className="error">
            {errors.form}
          </p>
        )}
        <button type="submit" className="primary" disabled={busy}>
          {busy ? "Creating account…" : "Create account"}
        </button>
        <p className="muted small">
          Already have an account? <Link to="/login">Sign in</Link>
        </p>
      </form>
    </main>
  );
}

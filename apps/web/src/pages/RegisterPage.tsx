import { passwordContextProblem, registerSchema } from "@cleartube/shared";
import { ApiError } from "../api";
import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import { useAuth } from "../auth";
import { Honeypot } from "../components/BotDefences";
import { useBotCheck } from "../components/useBotCheck";
import { Field } from "../components/Field";
import { Logo } from "../components/Layout";
import { LegalFooter } from "../components/LegalFooter";

export function RegisterPage() {
  const { register } = useAuth();
  const navigate = useNavigate();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const bot = useBotCheck("register");

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const input = {
      displayName: String(form.get("displayName")),
      email: String(form.get("email")),
      password: String(form.get("password")),
      acceptTerms: form.get("acceptTerms") === "on",
    };
    // Validate with the same schema the server uses, for instant feedback.
    const parsed = registerSchema.safeParse(input);
    const next: Record<string, string> = {};
    if (!parsed.success) {
      for (const issue of parsed.error.issues) next[String(issue.path[0])] ??= issue.message;
    }
    if (!next.password) {
      const contextual = passwordContextProblem(input.password, input);
      if (contextual) next.password = contextual;
    }
    if (input.password !== String(form.get("confirmPassword"))) {
      next.confirmPassword = "Passwords don't match";
    }
    if (bot.required && !bot.token) next.form = "Please complete the security check";
    if (Object.keys(next).length > 0) {
      setErrors(next);
      return;
    }
    setBusy(true);
    setErrors({});
    try {
      await register({
        ...input,
        acceptTerms: true,
        captchaToken: bot.token ?? undefined,
        website: String(form.get("website") ?? "") || undefined,
      });
      navigate("/onboarding", { replace: true });
    } catch (err) {
      // The server's password policy (e.g. a breached password) reports against the field.
      const field =
        err instanceof ApiError && Array.isArray(err.body.details)
          ? (err.body.details as { path: string }[])[0]?.path
          : undefined;
      const message = err instanceof Error ? err.message : "Sign up failed";
      setErrors(field === "password" ? { password: message } : { form: message });
      bot.reset(); // a token can only be used once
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
          hint="At least 15 characters. A few random words work well, like “violet kettle orbit drum”."
          error={errors.password}
        />
        <Field
          name="confirmPassword"
          label="Confirm password"
          type="password"
          autoComplete="new-password"
          error={errors.confirmPassword}
        />
        <label className="checkbox">
          <input
            type="checkbox"
            name="acceptTerms"
            aria-required="true"
            aria-invalid={!!errors.acceptTerms}
            aria-describedby={errors.acceptTerms ? "acceptTerms-error" : undefined}
          />{" "}
          I agree to the{" "}
          <Link to="/terms" target="_blank">
            Terms of Use
          </Link>{" "}
          (including the{" "}
          <a href="https://www.youtube.com/t/terms" target="_blank" rel="noopener noreferrer">
            YouTube Terms of Service
          </a>
          ) and the{" "}
          <Link to="/privacy" target="_blank">
            Privacy Policy
          </Link>
        </label>
        {errors.acceptTerms && (
          <p id="acceptTerms-error" role="alert" className="error small">
            {errors.acceptTerms}
          </p>
        )}
        <Honeypot />
        {bot.widget}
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
      <LegalFooter />
    </main>
  );
}

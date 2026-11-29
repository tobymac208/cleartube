import { useState, type FormEvent } from "react";
import { Link, Navigate } from "react-router";
import { api } from "../api";
import { useAuth } from "../auth";
import { Logo } from "../components/Layout";
import { LegalFooter } from "../components/LegalFooter";

/** For accounts created before the Terms and Privacy Policy existed. */
export function AgreePage() {
  const { user, setUser, logout } = useAuth();
  const [state, setState] = useState<"idle" | "busy" | "error">("idle");
  const [checked, setChecked] = useState(false);

  if (user?.termsAccepted) return <Navigate to="/feed" replace />;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setState("busy");
    try {
      setUser(await api.acceptTerms());
    } catch {
      setState("error");
    }
  }

  return (
    <>
      <main className="auth-page" id="main" tabIndex={-1}>
        <form className="card auth-card" onSubmit={(e) => void onSubmit(e)}>
          <Logo />
          <h1>Before you continue</h1>
          <p>
            ClearTube now has <Link to="/terms">Terms of Use</Link> and a{" "}
            <Link to="/privacy">Privacy Policy</Link>. They explain how ClearTube uses YouTube and
            your data. Please read and agree to them to keep using ClearTube.
          </p>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={checked}
              onChange={(e) => setChecked(e.target.checked)}
            />{" "}
            I agree to the Terms of Use (including the YouTube Terms of Service) and the Privacy
            Policy
          </label>
          {state === "error" && (
            <p role="alert" className="error small">
              Couldn&apos;t save that. Please try again.
            </p>
          )}
          <button type="submit" className="primary" disabled={!checked || state === "busy"}>
            Continue
          </button>
          <button type="button" className="link-button" onClick={() => void logout()}>
            Sign out instead
          </button>
          <p className="muted small">
            Don&apos;t want to agree? You can <Link to="/settings">delete your account</Link>{" "}
            instead.
          </p>
        </form>
      </main>
      <LegalFooter />
    </>
  );
}

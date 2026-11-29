import { Navigate, Outlet, useLocation } from "react-router";
import { useAuth } from "../auth";

export function Loading() {
  return (
    <div className="center-screen" role="status" aria-live="polite">
      <span className="muted">Loading…</span>
    </div>
  );
}

/** Only for signed-in people; others go to /login and come back afterwards. */
export function RequireAuth() {
  const { user } = useAuth();
  const location = useLocation();
  if (user === undefined) return <Loading />;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return <Outlet />;
}

/** Everything behind sign-in needs the person to have agreed to the Terms and Privacy Policy. */
export function RequireTerms() {
  const { user } = useAuth();
  if (user && !user.termsAccepted) return <Navigate to="/agree" replace />;
  return <Outlet />;
}

/** The feed needs at least one interest; send new accounts through onboarding first. */
export function RequireTopics() {
  const { user } = useAuth();
  if (user && user.topics.length === 0) return <Navigate to="/onboarding" replace />;
  return <Outlet />;
}

/** Admin pages: others are sent back to their feed. */
export function RequireAdmin() {
  const { user } = useAuth();
  if (!user?.isAdmin) return <Navigate to="/feed" replace />;
  return <Outlet />;
}

/** Sign-in and sign-up pages: skip them when already signed in. */
export function PublicOnly() {
  const { user } = useAuth();
  if (user === undefined) return <Loading />;
  if (user) return <Navigate to="/feed" replace />;
  return <Outlet />;
}

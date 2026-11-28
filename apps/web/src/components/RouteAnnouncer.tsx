import { useEffect, useRef } from "react";
import { useLocation } from "react-router";

const TITLES: Record<string, string> = {
  "/login": "Sign in",
  "/register": "Create account",
  "/forgot-password": "Reset your password",
  "/reset-password": "Choose a new password",
  "/verify-email": "Confirm your email",
  "/onboarding": "Choose your interests",
  "/feed": "Your feed",
  "/week": "Your week",
  "/settings": "Settings",
  "/filter": "How the filter works",
  "/admin": "Admin",
};

/**
 * Single-page apps don't reload on navigation, so screen readers aren't told the
 * page changed. On each route change, set a descriptive title and move focus to
 * the main content (not on first load, where the browser handles focus).
 */
export function RouteAnnouncer() {
  const { pathname } = useLocation();
  const first = useRef(true);

  useEffect(() => {
    const title = TITLES[pathname];
    document.title = title ? `${title} · ClearTube` : "ClearTube";
    if (first.current) {
      first.current = false;
      return;
    }
    const main = document.querySelector<HTMLElement>("main");
    if (main) {
      if (!main.hasAttribute("tabindex")) main.setAttribute("tabindex", "-1");
      main.focus({ preventScroll: false });
    }
  }, [pathname]);

  return null;
}

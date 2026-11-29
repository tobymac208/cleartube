import { NavLink, Outlet, useNavigate } from "react-router";
import { useAuth } from "../auth";
import { LegalFooter } from "./LegalFooter";
import { VerifyBanner } from "./VerifyBanner";

export function Logo() {
  return (
    <span className="logo">
      <svg viewBox="0 0 32 32" width="24" height="24" aria-hidden="true">
        <rect width="32" height="32" rx="8" fill="var(--accent)" />
        <path d="M13 10.5v11l9-5.5z" fill="var(--bg)" />
      </svg>
      ClearTube
    </span>
  );
}

export function Layout() {
  const { logout, user } = useAuth();
  const navigate = useNavigate();
  return (
    <div className="app">
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <header className="topbar">
        <NavLink to="/feed" className="logo-link" aria-label="ClearTube home">
          <Logo />
        </NavLink>
        <nav aria-label="Main">
          <NavLink to="/feed">Feed</NavLink>
          <NavLink to="/week">This week</NavLink>
          <NavLink to="/settings">Settings</NavLink>
          {user?.isAdmin && <NavLink to="/admin">Admin</NavLink>}
          <button
            type="button"
            className="link-button"
            onClick={() => void logout().then(() => navigate("/login"))}
          >
            Sign out
          </button>
        </nav>
      </header>
      <VerifyBanner />
      <main className="content" id="main" tabIndex={-1}>
        <Outlet />
      </main>
      <LegalFooter />
    </div>
  );
}

import { Link } from "react-router";

/** Privacy, Terms and YouTube's Terms, on every page (YouTube API policy III.A). */
export function LegalFooter() {
  return (
    <footer className="legal-footer small muted">
      <Link to="/privacy">Privacy</Link>
      <Link to="/terms">Terms</Link>
      <a href="https://www.youtube.com/t/terms" target="_blank" rel="noopener noreferrer">
        YouTube Terms of Service
      </a>
    </footer>
  );
}

import { Component, type ErrorInfo, type ReactNode } from "react";
import { reportError } from "../errorReporting";

/** Shows a calm fallback instead of a blank page if rendering fails, and reports it. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override componentDidCatch(error: Error, _info: ErrorInfo) {
    reportError("render", error);
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="content" id="main">
        <div className="card">
          <h1>Something went wrong</h1>
          <p>Sorry, this page hit an error. It has been reported.</p>
          <button type="button" onClick={() => window.location.reload()}>
            Reload
          </button>
        </div>
      </main>
    );
  }
}

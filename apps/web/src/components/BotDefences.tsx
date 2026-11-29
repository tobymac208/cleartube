import { useEffect, useRef, useState } from "react";

declare global {
  interface Window {
    turnstile?: {
      render(
        el: HTMLElement,
        opts: {
          sitekey: string;
          action: string;
          callback(token: string): void;
          "expired-callback"(): void;
          "error-callback"(): void;
        },
      ): string;
      reset(id: string): void;
      remove(id: string): void;
    };
  }
}

let scriptPromise: Promise<void> | undefined;
function loadTurnstile(): Promise<void> {
  scriptPromise ??= new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error("Couldn't load the security check"));
    document.head.appendChild(s);
  });
  return scriptPromise;
}

export function TurnstileWidget(props: {
  siteKey: string;
  action: string;
  onToken(token: string | null): void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  const { siteKey, action, onToken } = props;

  useEffect(() => {
    let id: string | undefined;
    let cancelled = false;
    loadTurnstile().then(
      () => {
        if (cancelled || !ref.current || !window.turnstile) return;
        id = window.turnstile.render(ref.current, {
          sitekey: siteKey,
          action,
          callback: (t) => onToken(t),
          "expired-callback": () => onToken(null),
          "error-callback": () => {
            onToken(null);
            setError("The security check failed to load. Please refresh and try again.");
          },
        });
      },
      (err: Error) => setError(err.message),
    );
    return () => {
      cancelled = true;
      if (id && window.turnstile) window.turnstile.remove(id);
    };
  }, [siteKey, action, onToken]);

  return (
    <div className="bot-check">
      <div ref={ref} />
      {error && (
        <p role="alert" className="error small">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * A field hidden from people (off-screen, out of the tab order, ignored by screen
 * readers) that simple bots fill in anyway.
 */
export function Honeypot() {
  return (
    <div className="hp" aria-hidden="true">
      <label>
        Website
        <input name="website" type="text" tabIndex={-1} autoComplete="off" defaultValue="" />
      </label>
    </div>
  );
}

import { useEffect, useState } from "react";
import { api } from "../api";
import { TurnstileWidget } from "./BotDefences";

let configPromise: Promise<{ turnstileSiteKey: string | null }> | undefined;
/**
 * The server's public settings, fetched once per page load. A failed request
 * isn't cached, so it can be retried; a successful `null` (check disabled) is.
 */
function serverConfig() {
  configPromise ??= api.config().catch((err: unknown) => {
    configPromise = undefined;
    throw err;
  });
  return configPromise;
}

/**
 * Cloudflare Turnstile, when the server has it configured. Reports its token
 * (or null when it expires). `resetKey` changes after a failed submit, since a
 * token can only be used once.
 */
export function useBotCheck(action: string) {
  const [siteKey, setSiteKey] = useState<string | null | undefined>(undefined);
  const [token, setToken] = useState<string | null>(null);
  const [resetKey, setResetKey] = useState(0);
  /** Bumped to retry loading the config after a failure. */
  const [configAttempt, setConfigAttempt] = useState(0);
  const [configFailed, setConfigFailed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    serverConfig().then(
      (c) => {
        if (cancelled) return;
        setConfigFailed(false);
        setSiteKey(c.turnstileSiteKey);
      },
      () => !cancelled && setConfigFailed(true),
    );
    return () => {
      cancelled = true;
    };
  }, [configAttempt]);
  return {
    /** True once we know whether a check is needed and, if so, it's been passed. */
    ready: siteKey === null || (siteKey !== undefined && token !== null),
    required: Boolean(siteKey),
    token,
    /** After a failed submit: a fresh widget (tokens are single-use), and a config retry if it failed. */
    reset: () => {
      setToken(null);
      setResetKey((k) => k + 1);
      if (configFailed) setConfigAttempt((n) => n + 1);
    },
    widget: siteKey ? (
      <TurnstileWidget key={resetKey} siteKey={siteKey} action={action} onToken={setToken} />
    ) : null,
  };
}

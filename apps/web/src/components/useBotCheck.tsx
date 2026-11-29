import { useEffect, useState } from "react";
import { api } from "../api";
import { TurnstileWidget } from "./BotDefences";

let configPromise: Promise<{ turnstileSiteKey: string | null }> | undefined;
/** The server's public settings, fetched once per page load. */
function serverConfig() {
  configPromise ??= api.config().catch(() => ({ turnstileSiteKey: null }));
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
  useEffect(() => {
    void serverConfig().then((c) => setSiteKey(c.turnstileSiteKey));
  }, []);
  return {
    /** True once we know whether a check is needed and, if so, it's been passed. */
    ready: siteKey === null || (siteKey !== undefined && token !== null),
    required: Boolean(siteKey),
    token,
    reset: () => {
      setToken(null);
      setResetKey((k) => k + 1);
    },
    widget: siteKey ? (
      <TurnstileWidget key={resetKey} siteKey={siteKey} action={action} onToken={setToken} />
    ) : null,
  };
}

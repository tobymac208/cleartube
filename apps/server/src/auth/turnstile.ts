/**
 * Cloudflare Turnstile: a privacy-friendly bot check, usually invisible to people.
 * https://developers.cloudflare.com/turnstile/get-started/server-side-validation/
 */
export interface BotCheck {
  /** True if the token proves a human completed the check for this action. */
  verify(token: string | undefined, action: string): Promise<boolean>;
}

export class TurnstileVerifier implements BotCheck {
  constructor(
    private readonly secret: string,
    /** The site's hostname; tokens issued for other sites are rejected. */
    private readonly hostname: string,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async verify(token: string | undefined, action: string): Promise<boolean> {
    if (!token) return false;
    try {
      // The visitor's IP is deliberately not sent (it's optional).
      const res = await this.fetchFn("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
        method: "POST",
        body: new URLSearchParams({ secret: this.secret, response: token }),
        signal: AbortSignal.timeout(5_000),
      });
      if (!res.ok) return false;
      const data = (await res.json()) as { success?: boolean; action?: string; hostname?: string };
      return data.success === true && data.action === action && data.hostname === this.hostname;
    } catch {
      // Fail closed: if the check can't run, bots mustn't get through.
      return false;
    }
  }
}

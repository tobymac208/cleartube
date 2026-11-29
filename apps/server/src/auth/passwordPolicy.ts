import { createHash } from "node:crypto";
import { passwordContextProblem, passwordSchema } from "@cleartube/shared";
import type { Logger } from "../logger";
import commonPasswordList from "./common-passwords";

const COMMON = new Set(commonPasswordList.split("\n"));

export interface PwnedChecker {
  /** Times the password appears in known breaches; null if the check couldn't run. */
  count(password: string): Promise<number | null>;
}

/**
 * Have I Been Pwned's Pwned Passwords range API, using k-anonymity: only the
 * first 5 hex characters of the password's SHA-1 leave the server, and the
 * response is padded so its size doesn't hint at the result.
 * https://haveibeenpwned.com/API/v3#PwnedPasswords
 */
export class HibpChecker implements PwnedChecker {
  constructor(
    private readonly fetchFn: typeof fetch = fetch,
    private readonly timeoutMs = 3_000,
  ) {}

  async count(password: string): Promise<number | null> {
    const hash = createHash("sha1").update(password).digest("hex").toUpperCase();
    const prefix = hash.slice(0, 5);
    const suffix = hash.slice(5);
    try {
      const res = await this.fetchFn(`https://api.pwnedpasswords.com/range/${prefix}`, {
        headers: { "Add-Padding": "true", "User-Agent": "cleartube-password-check" },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!res.ok) return null;
      for (const line of (await res.text()).split("\n")) {
        const [s, n] = line.trim().split(":");
        if (s === suffix) return Number(n);
      }
      return 0;
    } catch {
      return null;
    }
  }
}

export interface PasswordContext {
  email?: string;
  displayName?: string;
}

/**
 * The full password policy (NIST SP 800-63B rev 4): length, context words,
 * repetition, a built-in list of common long passwords, and known breaches.
 * Returns a message to show, or null if the password is acceptable. If the
 * breach service is unreachable the other checks still apply (fail open), so an
 * outage can't block sign-ups.
 */
export async function checkPassword(
  password: string,
  ctx: PasswordContext,
  deps: { pwned?: PwnedChecker; logger?: Logger } = {},
): Promise<string | null> {
  const parsed = passwordSchema.safeParse(password);
  if (!parsed.success) return parsed.error.issues[0]!.message;

  const contextual = passwordContextProblem(password, ctx);
  if (contextual) return contextual;

  const tooCommon = "That password is too common. Try a few random words together.";
  if (COMMON.has(password.toLowerCase())) return tooCommon;

  if (deps.pwned) {
    const n = await deps.pwned.count(password);
    if (n === null) deps.logger?.warn("breached-password check unavailable; skipped");
    else if (n > 0) {
      return "That password has appeared in a data breach, so attackers try it. Please choose another.";
    }
  }
  return null;
}

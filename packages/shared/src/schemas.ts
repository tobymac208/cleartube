import { z } from "zod";
import {
  BREAK_EVERY_OPTIONS,
  DAILY_LIMIT_MAX,
  DAILY_LIMIT_MIN,
  MAX_BLOCKED_WORDS,
  MAX_TOPICS,
  isValidTimeZone,
} from "./limits";
import type { FilterReason } from "./filter";
import { TOPIC_IDS } from "./topics";

export const emailSchema = z.string().trim().toLowerCase().max(254).pipe(z.email());

/**
 * NIST SP 800-63B rev 4 (single-factor passwords): at least 15 characters, no
 * composition rules. Breached and context-specific passwords are rejected by
 * the server's password policy, and `passwordContextProblem` below.
 */
export const PASSWORD_MIN_LENGTH = 15;
export const PASSWORD_MAX_LENGTH = 200;

export const passwordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Password must be at least ${PASSWORD_MIN_LENGTH} characters`)
  .max(PASSWORD_MAX_LENGTH, `Password must be at most ${PASSWORD_MAX_LENGTH} characters`);

/** No single character may make up more than this share of a password (spaces ignored). */
export const MAX_SINGLE_CHARACTER_SHARE = 0.5;

/** Words too tied to the account or the service to be part of its password. */
function contextWords(ctx: { email?: string; displayName?: string }): string[] {
  const local = (ctx.email ?? "").split("@")[0] ?? "";
  // The app's former name too, since longtime users may still think of it.
  return [
    "melwroll",
    "cleartube",
    local,
    ...local.split(/[._+-]+/),
    ...(ctx.displayName ?? "").split(/\s+/),
  ]
    .map((w) => w.toLowerCase())
    .filter((w) => w.length >= 4);
}

/**
 * Checks NIST asks for that don't need a server: the password mustn't contain
 * the person's email name, display name or the service name, and mustn't be
 * mostly one repeated character. Returns a message, or null if it's fine.
 */
export function passwordContextProblem(
  password: string,
  ctx: { email?: string; displayName?: string } = {},
): string | null {
  const lower = password.toLowerCase();
  if (contextWords(ctx).some((w) => lower.includes(w))) {
    return "Don't include your name, email or the app's name (“Melwroll” or “ClearTube”) in your password";
  }
  const chars = [...lower.replace(/\s/g, "")];
  const counts = new Map<string, number>();
  for (const ch of chars) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  const dominant = Math.max(0, ...counts.values());
  if (counts.size < 4 || dominant / chars.length > MAX_SINGLE_CHARACTER_SHARE) {
    return "That password is too repetitive";
  }
  return null;
}

export const displayNameSchema = z.string().trim().min(1).max(50);

export const timeZoneSchema = z
  .string()
  .max(64)
  .refine(isValidTimeZone, { message: "Unknown time zone" });

/** Bot defences sent with public forms: a Turnstile token, and a honeypot field humans never fill. */
const botFields = {
  captchaToken: z.string().max(4096).optional(),
  website: z.string().max(500).optional(),
};

export const registerSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  displayName: displayNameSchema,
  timezone: timeZoneSchema.optional(),
  /** Agreement to Melwroll's terms (which include YouTube's) and privacy policy. */
  acceptTerms: z.literal(true, "Please agree to the Terms and Privacy Policy"),
  ...botFields,
});
export type RegisterInput = z.input<typeof registerSchema>;

export const loginSchema = z.object({
  email: emailSchema,
  // Don't enforce the length policy on login: a policy change must not lock people out.
  password: z.string().min(1).max(200),
});
export type LoginInput = z.input<typeof loginSchema>;

export const interestsSchema = z.object({
  topics: z
    .array(z.enum(TOPIC_IDS))
    .min(1, "Pick at least one interest")
    .max(MAX_TOPICS, `Pick at most ${MAX_TOPICS} interests`)
    .transform((ids) => [...new Set(ids)]),
});
export type InterestsInput = z.input<typeof interestsSchema>;

const timeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM (24-hour)");

export const quietHoursSchema = z
  .object({ start: timeSchema, end: timeSchema })
  .refine((q) => q.start !== q.end, { message: "Start and end must differ" });

export const blockedWordsSchema = z
  .array(z.string().trim().toLowerCase().min(2, "Words need at least 2 characters").max(40))
  .max(MAX_BLOCKED_WORDS, `At most ${MAX_BLOCKED_WORDS} blocked words`)
  .transform((ws) => [...new Set(ws)]);

export const settingsSchema = z
  .object({
    displayName: displayNameSchema,
    dailyLimit: z.number().int().min(DAILY_LIMIT_MIN).max(DAILY_LIMIT_MAX),
    timezone: timeZoneSchema,
    /** null turns quiet hours off. */
    quietHours: quietHoursSchema.nullable(),
    breakEvery: z.union(BREAK_EVERY_OPTIONS.map((n) => z.literal(n))),
    blockedWords: blockedWordsSchema,
  })
  .partial();
export type SettingsInput = z.input<typeof settingsSchema>;

export const viewSchema = z.object({ videoId: z.string().min(1).max(64) });

export const feedbackSchema = z.object({
  videoId: z.string().min(1).max(64),
  value: z.union([z.literal(1), z.literal(-1)]),
});
export type FeedbackInput = z.input<typeof feedbackSchema>;

export const deleteAccountSchema = z.object({ password: z.string().min(1).max(200) });

/** One-time tokens from email links: 32 random bytes, base64url. */
export const emailTokenSchema = z.string().min(20).max(100);

export const forgotPasswordSchema = z.object({ email: emailSchema, ...botFields });
export type ForgotPasswordInput = z.input<typeof forgotPasswordSchema>;

export const resetPasswordSchema = z.object({
  token: emailTokenSchema,
  password: passwordSchema,
});
export type ResetPasswordInput = z.input<typeof resetPasswordSchema>;

export const confirmEmailSchema = z.object({ token: emailTokenSchema });

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: passwordSchema,
});
export type ChangePasswordInput = z.input<typeof changePasswordSchema>;

export const changeEmailSchema = z.object({
  newEmail: emailSchema,
  password: z.string().min(1).max(200),
});
export type ChangeEmailInput = z.input<typeof changeEmailSchema>;

/** What a person can report a reel for: the filter's own categories, or something else. */
export const REPORT_REASONS = [
  "politics",
  "distressing",
  "outrage",
  "clickbait",
  "low-effort",
  "other",
] as const satisfies readonly (FilterReason | "other")[];
export type ReportReason = (typeof REPORT_REASONS)[number];

export const reportSchema = z.object({
  videoId: z.string().min(1).max(64),
  reason: z.enum(REPORT_REASONS),
  note: z.string().trim().max(500).optional(),
});
export type ReportInput = z.input<typeof reportSchema>;

export const moderationSchema = z.object({ decision: z.enum(["removed", "allowed"]) });
export type ModerationInput = z.input<typeof moderationSchema>;

export const adminTermSchema = z.object({
  term: z.string().trim().toLowerCase().min(2).max(60),
});

/** The browser's WebAuthn response is verified by the server library; only its envelope is checked here. */
const webauthnResponseSchema = z.object({ id: z.string().min(1).max(1024) }).loose();

export const passkeyRegisterSchema = z.object({
  challengeId: emailTokenSchema,
  response: webauthnResponseSchema,
  name: z.string().trim().min(1).max(50).optional(),
});

export const passkeyFinishSchema = z.object({
  challengeId: emailTokenSchema,
  response: webauthnResponseSchema,
});

/**
 * An error from the web app, forwarded to the error tracker. Only the page path
 * is sent (never the query string: emailed links carry one-time tokens there).
 */
export const clientErrorSchema = z.object({
  kind: z.enum(["error", "unhandledrejection", "render"]),
  name: z.string().max(100).optional(),
  message: z.string().max(1000),
  stack: z.string().max(8000).optional(),
  path: z
    .string()
    .max(300)
    .regex(/^\/[^?#]*$/, "Path only, without query string")
    .optional(),
  release: z.string().max(100).optional(),
});
export type ClientErrorInput = z.input<typeof clientErrorSchema>;

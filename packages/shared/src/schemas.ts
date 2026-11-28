import { z } from "zod";
import { DAILY_LIMIT_MAX, DAILY_LIMIT_MIN, MAX_TOPICS, isValidTimeZone } from "./limits";
import { TOPIC_IDS } from "./topics";

export const emailSchema = z.string().trim().toLowerCase().max(254).pipe(z.email());

/** NIST 800-63B style: length over composition rules. */
export const passwordSchema = z
  .string()
  .min(10, "Password must be at least 10 characters")
  .max(200, "Password must be at most 200 characters");

export const displayNameSchema = z.string().trim().min(1).max(50);

export const timeZoneSchema = z
  .string()
  .max(64)
  .refine(isValidTimeZone, { message: "Unknown time zone" });

export const registerSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  displayName: displayNameSchema,
  timezone: timeZoneSchema.optional(),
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

export const settingsSchema = z
  .object({
    displayName: displayNameSchema,
    dailyLimit: z.number().int().min(DAILY_LIMIT_MIN).max(DAILY_LIMIT_MAX),
    timezone: timeZoneSchema,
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

export const forgotPasswordSchema = z.object({ email: emailSchema });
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

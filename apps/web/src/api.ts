import type {
  AdminStats,
  ChangeEmailInput,
  ChangePasswordInput,
  ClientErrorInput,
  DailyStatus,
  FeedbackInput,
  FeedResponse,
  InterestsInput,
  Passkey,
  LoginInput,
  RegisterInput,
  ReportedReel,
  ReportInput,
  ResetPasswordInput,
  SettingsInput,
  TodaySummary,
  User,
  WeekSummary,
} from "@cleartube/shared";

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly body: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    credentials: "same-origin",
    headers: body !== undefined ? { "content-type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return undefined as T;
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const message = typeof data.error === "string" ? data.error : `Request failed (${res.status})`;
    throw new ApiError(res.status, message, data);
  }
  return data as T;
}

export const api = {
  config: () =>
    request<{ turnstileSiteKey: string | null; contactEmail: string | null }>("GET", "/config"),
  reportError: (input: ClientErrorInput) => request<void>("POST", "/client-errors", input),
  me: () => request<{ user: User }>("GET", "/auth/me").then((r) => r.user),
  login: (input: LoginInput) =>
    request<{ user: User }>("POST", "/auth/login", input).then((r) => r.user),
  register: (input: RegisterInput) =>
    request<{ user: User }>("POST", "/auth/register", input).then((r) => r.user),
  logout: () => request<void>("POST", "/auth/logout"),
  logoutAll: () => request<void>("POST", "/auth/logout-all"),

  forgotPassword: (input: { email: string; captchaToken?: string; website?: string }) =>
    request<{ message: string }>("POST", "/auth/password/forgot", input),
  resetPassword: (input: ResetPasswordInput) =>
    request<void>("POST", "/auth/password/reset", input),
  confirmEmail: (token: string) =>
    request<{ user: User }>("POST", "/auth/email/confirm", { token }).then((r) => r.user),
  resendVerification: () => request<void>("POST", "/auth/email/verify/resend"),
  changePassword: (input: ChangePasswordInput) => request<void>("POST", "/me/password", input),
  changeEmail: (input: ChangeEmailInput) =>
    request<{ user: User }>("POST", "/me/email", input).then((r) => r.user),
  cancelEmailChange: () =>
    request<{ user: User }>("DELETE", "/me/email/pending").then((r) => r.user),

  setInterests: (input: InterestsInput) =>
    request<{ user: User }>("PUT", "/me/interests", input).then((r) => r.user),
  updateSettings: (input: SettingsInput) =>
    request<{ user: User }>("PATCH", "/me/settings", input).then((r) => r.user),
  deleteAccount: (password: string) => request<void>("DELETE", "/me", { password }),
  acceptTerms: () => request<{ user: User }>("POST", "/me/accept-terms").then((r) => r.user),

  feed: () => request<FeedResponse>("GET", "/feed"),
  recordView: (videoId: string) => request<DailyStatus>("POST", "/feed/views", { videoId }),
  feedback: (input: FeedbackInput) => request<void>("POST", "/feed/feedback", input),
  today: () => request<TodaySummary>("GET", "/feed/today"),
  report: (input: ReportInput) => request<void>("POST", "/feed/reports", input),
  week: () => request<WeekSummary>("GET", "/feed/week"),

  passkeys: {
    list: () => request<{ passkeys: Passkey[] }>("GET", "/me/passkeys").then((r) => r.passkeys),
    registrationOptions: () =>
      request<{ challengeId: string; options: unknown }>("POST", "/me/passkeys/options"),
    register: (input: { challengeId: string; response: unknown; name: string }) =>
      request<{ passkey: Passkey }>("POST", "/me/passkeys", input).then((r) => r.passkey),
    remove: (id: string) => request<void>("DELETE", `/me/passkeys/${encodeURIComponent(id)}`),
    loginOptions: () =>
      request<{ challengeId: string; options: unknown }>("POST", "/auth/passkey/options"),
    login: (input: { challengeId: string; response: unknown }) =>
      request<{ user: User }>("POST", "/auth/passkey/login", input).then((r) => r.user),
  },

  admin: {
    stats: () => request<AdminStats>("GET", "/admin/stats"),
    reports: () =>
      request<{ reports: ReportedReel[] }>("GET", "/admin/reports").then((r) => r.reports),
    decide: (videoId: string, decision: "removed" | "allowed") =>
      request<void>("POST", `/admin/reports/${encodeURIComponent(videoId)}`, { decision }),
    terms: () =>
      request<{ terms: { term: string }[] }>("GET", "/admin/terms").then((r) =>
        r.terms.map((t) => t.term),
      ),
    addTerm: (term: string) => request<void>("POST", "/admin/terms", { term }),
    removeTerm: (term: string) =>
      request<void>("DELETE", `/admin/terms/${encodeURIComponent(term)}`),
  },
};

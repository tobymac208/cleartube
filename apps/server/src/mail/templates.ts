import type { MailMessage } from "./mailer";

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

interface Template {
  subject: string;
  /** Paragraphs of plain text. */
  paragraphs: string[];
  action?: { label: string; url: string };
  footer?: string;
}

function render(to: string, t: Template): MailMessage {
  const text = [
    ...t.paragraphs,
    ...(t.action ? [`${t.action.label}: ${t.action.url}`] : []),
    ...(t.footer ? [t.footer] : []),
    "— ClearTube",
  ].join("\n\n");

  const html = `<!doctype html>
<html><body style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;line-height:1.5;color:#1f2328;background:#f6f4ef;padding:24px">
<div style="max-width:480px;margin:0 auto;background:#fff;border:1px solid #e2ded5;border-radius:14px;padding:24px">
<p style="font-weight:700;margin-top:0">ClearTube</p>
${t.paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join("\n")}
${
  t.action
    ? `<p><a href="${escapeHtml(t.action.url)}" style="display:inline-block;background:#3d7a6b;color:#fff;text-decoration:none;padding:10px 18px;border-radius:999px;font-weight:600">${escapeHtml(t.action.label)}</a></p>
<p style="font-size:13px;color:#5f6670">Or paste this link into your browser:<br>${escapeHtml(t.action.url)}</p>`
    : ""
}
${t.footer ? `<p style="font-size:13px;color:#5f6670">${escapeHtml(t.footer)}</p>` : ""}
</div></body></html>`;

  return { to, subject: t.subject, text, html };
}

export function verifyEmailMessage(to: string, name: string, url: string): MailMessage {
  return render(to, {
    subject: "Confirm your email for ClearTube",
    paragraphs: [
      `Hi ${name},`,
      "Please confirm this is your email address. We use it only to help you get back into your account.",
    ],
    action: { label: "Confirm email", url },
    footer:
      "This link expires in 24 hours. If you didn't create a ClearTube account, ignore this email.",
  });
}

export function resetPasswordMessage(to: string, url: string): MailMessage {
  return render(to, {
    subject: "Reset your ClearTube password",
    paragraphs: ["Someone (hopefully you) asked to reset the password for your ClearTube account."],
    action: { label: "Choose a new password", url },
    footer:
      "This link expires in 1 hour and can be used once. If you didn't ask for this, you can ignore this email: your password hasn't changed.",
  });
}

export function confirmEmailChangeMessage(to: string, url: string): MailMessage {
  return render(to, {
    subject: "Confirm your new email for ClearTube",
    paragraphs: ["Confirm this address to make it the email for your ClearTube account."],
    action: { label: "Confirm new email", url },
    footer: "This link expires in 24 hours. If you didn't ask for this, ignore this email.",
  });
}

export function emailChangeRequestedNotice(to: string, newEmail: string): MailMessage {
  return render(to, {
    subject: "Your ClearTube email is being changed",
    paragraphs: [
      `Someone signed in to your ClearTube account asked to change its email to ${newEmail}. It won't change until that address is confirmed.`,
      "If this wasn't you, reset your password now and use “Sign out everywhere” in Settings.",
    ],
  });
}

export function passwordChangedNotice(to: string): MailMessage {
  return render(to, {
    subject: "Your ClearTube password was changed",
    paragraphs: [
      "The password for your ClearTube account was just changed, and other devices were signed out.",
      "If this wasn't you, reset your password straight away using “Forgot password” on the sign-in page.",
    ],
  });
}

export function signInAttemptsNotice(to: string, resetUrl: string): MailMessage {
  return render(to, {
    subject: "Failed sign-in attempts on your ClearTube account",
    paragraphs: [
      "Someone entered the wrong password for your ClearTube account several times, so password sign-in has been paused for a while.",
      "If this was you, no action is needed: wait a few minutes, or reset your password. If it wasn't, your password wasn't accepted, but consider choosing a new one and adding a passkey.",
    ],
    action: { label: "Reset your password", url: resetUrl },
  });
}

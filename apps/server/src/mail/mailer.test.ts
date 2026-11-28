import { describe, expect, it } from "vitest";
import { ConsoleMailer, createMailer, SmtpMailer, SuppressingMailer } from "./mailer";

const base = { mailFrom: "ClearTube <a@example.com>" };

describe("createMailer", () => {
  it("never uses the link-printing console mailer in production", () => {
    expect(createMailer({ ...base, smtpUrl: undefined, isProduction: true })).toBeInstanceOf(
      SuppressingMailer,
    );
    expect(createMailer({ ...base, smtpUrl: undefined, isProduction: false })).toBeInstanceOf(
      ConsoleMailer,
    );
    expect(
      createMailer({ ...base, smtpUrl: "smtp://localhost:2525", isProduction: true }),
    ).toBeInstanceOf(SmtpMailer);
  });
});

describe("SuppressingMailer", () => {
  it("logs only the subject: no recipient, no body, no token", async () => {
    const lines: string[] = [];
    await new SuppressingMailer((l) => lines.push(l)).send({
      to: "ada@example.com",
      subject: "Reset your ClearTube password",
      text: "Choose a new password: https://x/reset-password?token=SECRET",
      html: "<a href='https://x/reset-password?token=SECRET'>",
    });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("Reset your ClearTube password");
    expect(lines[0]).not.toContain("SECRET");
    expect(lines[0]).not.toContain("ada@example.com");
  });
});

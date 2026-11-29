import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as ApiModule from "./api";
import { api, ApiError } from "./api";
import { renderApp, testUser } from "./test/render";

vi.mock("./api", async (importOriginal) => {
  const mod = await importOriginal<typeof ApiModule>();
  const { deepMock } = await import("./test/apiMock");
  return { ...mod, api: deepMock(mod.api) };
});

const mocked = vi.mocked(api, { deep: true });
const TOKEN = "t".repeat(43);

beforeEach(() => {
  vi.resetAllMocks();
  mocked.config.mockResolvedValue({ turnstileSiteKey: null, contactEmail: null });
  mocked.passkeys.list.mockResolvedValue([]);
  mocked.me.mockRejectedValue(new ApiError(401, "Not signed in"));
});

describe("forgot password", () => {
  it("is linked from sign-in and shows the same confirmation for any address", async () => {
    mocked.forgotPassword.mockResolvedValue({
      message: "If an account exists for that email, we've sent a reset link.",
    });
    renderApp("/login");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("link", { name: /forgot your password/i }));
    await user.type(await screen.findByLabelText("Email"), "ada@example.com");
    await user.click(screen.getByRole("button", { name: "Send reset link" }));
    expect(mocked.forgotPassword).toHaveBeenCalledWith({ email: "ada@example.com" });
    expect(await screen.findByRole("status")).toHaveTextContent(/if an account exists/i);
  });
});

describe("reset password", () => {
  it("sets a new password from the link and returns to sign-in", async () => {
    mocked.resetPassword.mockResolvedValue(undefined);
    renderApp(`/reset-password?token=${TOKEN}`);
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("New password"), "a brand new passphrase");
    await user.type(screen.getByLabelText("Confirm new password"), "a brand new passphrase");
    await user.click(screen.getByRole("button", { name: "Set new password" }));

    expect(mocked.resetPassword).toHaveBeenCalledWith({
      token: TOKEN,
      password: "a brand new passphrase",
    });
    expect(await screen.findByRole("heading", { name: "Welcome back" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(/password updated/i);
  });

  it("checks the confirmation matches before calling the server", async () => {
    renderApp(`/reset-password?token=${TOKEN}`);
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("New password"), "a brand new passphrase");
    await user.type(screen.getByLabelText("Confirm new password"), "something else entirely");
    await user.click(screen.getByRole("button", { name: "Set new password" }));
    expect(await screen.findByText("Passwords don't match")).toBeInTheDocument();
    expect(mocked.resetPassword).not.toHaveBeenCalled();
  });

  it("explains an expired link and offers a new one", async () => {
    mocked.resetPassword.mockRejectedValue(
      new ApiError(400, "This reset link is invalid or has expired. Please request a new one."),
    );
    renderApp(`/reset-password?token=${TOKEN}`);
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("New password"), "a brand new passphrase");
    await user.type(screen.getByLabelText("Confirm new password"), "a brand new passphrase");
    await user.click(screen.getByRole("button", { name: "Set new password" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/expired/i);
    expect(screen.getByRole("link", { name: /request a new link/i })).toBeInTheDocument();
  });

  it("handles a link with no token", async () => {
    renderApp("/reset-password");
    expect(await screen.findByRole("heading", { name: "Link not valid" })).toBeInTheDocument();
  });
});

describe("forgot password when signed in", () => {
  it("is reachable from an expired reset link even with an active session", async () => {
    mocked.me.mockResolvedValue(testUser);
    mocked.resetPassword.mockRejectedValue(new ApiError(400, "This reset link has expired."));
    renderApp(`/reset-password?token=${TOKEN}`);
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("New password"), "a brand new passphrase");
    await user.type(screen.getByLabelText("Confirm new password"), "a brand new passphrase");
    await user.click(screen.getByRole("button", { name: "Set new password" }));
    await user.click(await screen.findByRole("link", { name: /request a new link/i }));
    expect(await screen.findByRole("heading", { name: "Reset your password" })).toBeInTheDocument();
  });
});

describe("verify email", () => {
  it("only confirms when the button is pressed (scanners can't burn the link)", async () => {
    mocked.confirmEmail.mockResolvedValue({ ...testUser, emailVerified: true });
    renderApp(`/verify-email?token=${TOKEN}`);
    const button = await screen.findByRole("button", { name: "Confirm email" });
    expect(mocked.confirmEmail).not.toHaveBeenCalled();
    await userEvent.setup().click(button);
    expect(mocked.confirmEmail).toHaveBeenCalledWith(TOKEN);
    expect(await screen.findByRole("heading", { name: "Email confirmed" })).toBeInTheDocument();
  });
});

describe("verification banner", () => {
  it("prompts unverified accounts and re-sends the link", async () => {
    mocked.me.mockResolvedValue({ ...testUser, emailVerified: false });
    mocked.resendVerification.mockResolvedValue(undefined);
    renderApp("/settings");
    const banner = await screen.findByRole("region", { name: "Email verification" });
    await userEvent.setup().click(screen.getByRole("button", { name: "Resend link" }));
    expect(mocked.resendVerification).toHaveBeenCalled();
    await waitFor(() => expect(banner).toHaveTextContent(/sent/i));
  });

  it("keeps the resend button after a failure so it can be retried", async () => {
    mocked.me.mockResolvedValue({ ...testUser, emailVerified: false });
    mocked.resendVerification
      .mockRejectedValueOnce(new ApiError(500, "Couldn't send"))
      .mockResolvedValueOnce(undefined);
    renderApp("/settings");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Resend link" }));
    expect(await screen.findByText("Couldn't send")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Resend link" }));
    expect(await screen.findByText(/sent\. check/i)).toBeInTheDocument();
    expect(mocked.resendVerification).toHaveBeenCalledTimes(2);
  });

  it("isn't shown once verified", async () => {
    mocked.me.mockResolvedValue(testUser);
    renderApp("/settings");
    await screen.findByRole("heading", { name: "Settings" });
    expect(screen.queryByRole("region", { name: "Email verification" })).toBeNull();
  });
});

describe("settings: security", () => {
  beforeEach(() => {
    mocked.me.mockResolvedValue(testUser);
  });

  it("changes the password", async () => {
    mocked.changePassword.mockResolvedValue(undefined);
    renderApp("/settings");
    const user = userEvent.setup();
    await user.type(
      await screen.findByLabelText("Current password", { selector: "#field-currentPassword" }),
      "correct horse battery",
    );
    await user.type(screen.getByLabelText("New password"), "a brand new passphrase");
    await user.type(screen.getByLabelText("Confirm new password"), "a brand new passphrase");
    await user.click(screen.getByRole("button", { name: "Change password" }));
    expect(mocked.changePassword).toHaveBeenCalledWith({
      currentPassword: "correct horse battery",
      newPassword: "a brand new passphrase",
    });
    expect(await screen.findByText(/other devices have been signed out/i)).toBeInTheDocument();
  });

  it("starts an email change and shows it as pending", async () => {
    mocked.changeEmail.mockResolvedValue({ ...testUser, pendingEmail: "ada@new.example" });
    renderApp("/settings");
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("New email"), "ada@new.example");
    await user.type(
      screen.getByLabelText("Current password", { selector: "#field-emailPassword" }),
      "correct horse battery",
    );
    await user.click(screen.getByRole("button", { name: "Change email" }));
    expect(mocked.changeEmail).toHaveBeenCalledWith({
      newEmail: "ada@new.example",
      password: "correct horse battery",
    });
    expect(await screen.findByText(/waiting for/i)).toHaveTextContent("ada@new.example");
  });

  it("disables Cancel while an email change is in flight", async () => {
    let finish!: (u: typeof testUser) => void;
    mocked.me.mockResolvedValue({ ...testUser, pendingEmail: "old@pending.example" });
    mocked.changeEmail.mockReturnValue(new Promise((r) => (finish = r)));
    renderApp("/settings");
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("New email"), "ada@new.example");
    await user.type(
      screen.getByLabelText("Current password", { selector: "#field-emailPassword" }),
      "correct horse battery",
    );
    await user.click(screen.getByRole("button", { name: "Change email" }));
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    finish({ ...testUser, pendingEmail: "ada@new.example" });
    await waitFor(() => expect(screen.getByRole("button", { name: "Cancel" })).toBeEnabled());
  });

  it("signs out everywhere", async () => {
    mocked.logoutAll.mockResolvedValue(undefined);
    renderApp("/settings");
    await userEvent
      .setup()
      .click(await screen.findByRole("button", { name: "Sign out everywhere" }));
    expect(mocked.logoutAll).toHaveBeenCalled();
    expect(await screen.findByRole("heading", { name: "Welcome back" })).toBeInTheDocument();
  });
});

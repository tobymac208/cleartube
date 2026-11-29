import { screen } from "@testing-library/react";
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

const browser = vi.hoisted(() => ({
  supported: true,
  startAuthentication: vi.fn(),
  startRegistration: vi.fn(),
}));
vi.mock("@simplewebauthn/browser", () => ({
  browserSupportsWebAuthn: () => browser.supported,
  startAuthentication: browser.startAuthentication,
  startRegistration: browser.startRegistration,
}));

const mocked = vi.mocked(api, { deep: true });

beforeEach(() => {
  vi.resetAllMocks();
  mocked.config.mockResolvedValue({ turnstileSiteKey: null, contactEmail: null });
  browser.supported = true;
  mocked.passkeys.list.mockResolvedValue([]);
  mocked.feed.mockResolvedValue({
    day: "2026-06-01",
    limit: 50,
    viewedToday: 0,
    remaining: 50,
    limitReached: false,
    exhausted: true,
    quiet: false,
    items: [],
  });
});

describe("passkey sign-in", () => {
  beforeEach(() => {
    mocked.me.mockRejectedValue(new ApiError(401, "Not signed in"));
  });

  it("signs in with the device's passkey", async () => {
    mocked.passkeys.loginOptions.mockResolvedValue({
      challengeId: "c1",
      options: { challenge: "x" },
    });
    browser.startAuthentication.mockResolvedValue({ id: "cred" });
    mocked.passkeys.login.mockResolvedValue(testUser);
    renderApp("/login");
    await userEvent
      .setup()
      .click(await screen.findByRole("button", { name: /sign in with a passkey/i }));
    expect(browser.startAuthentication).toHaveBeenCalledWith({ optionsJSON: { challenge: "x" } });
    expect(mocked.passkeys.login).toHaveBeenCalledWith({
      challengeId: "c1",
      response: { id: "cred" },
    });
    expect(await screen.findByText(/everything for now/i)).toBeInTheDocument();
  });

  it("explains a cancelled prompt", async () => {
    mocked.passkeys.loginOptions.mockResolvedValue({ challengeId: "c1", options: {} });
    browser.startAuthentication.mockRejectedValue(
      Object.assign(new Error("denied"), { name: "NotAllowedError" }),
    );
    renderApp("/login");
    await userEvent
      .setup()
      .click(await screen.findByRole("button", { name: /sign in with a passkey/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/cancelled or timed out/i);
  });

  it("isn't offered in browsers without passkey support", async () => {
    browser.supported = false;
    renderApp("/login");
    await screen.findByRole("heading", { name: "Welcome back" });
    expect(screen.queryByRole("button", { name: /passkey/i })).toBeNull();
  });
});

describe("managing passkeys in settings", () => {
  it("adds and removes a passkey", async () => {
    mocked.me.mockResolvedValue(testUser);
    mocked.passkeys.registrationOptions.mockResolvedValue({
      challengeId: "c2",
      options: { rp: {} },
    });
    browser.startRegistration.mockResolvedValue({ id: "new-cred" });
    mocked.passkeys.register.mockResolvedValue({
      id: "new-cred",
      name: "Linux computer",
      createdAt: Date.UTC(2026, 5, 1),
      lastUsedAt: null,
    });
    mocked.passkeys.remove.mockResolvedValue(undefined);
    renderApp("/settings");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Add a passkey" }));
    expect(mocked.passkeys.register).toHaveBeenCalledWith(
      expect.objectContaining({ challengeId: "c2", response: { id: "new-cred" } }),
    );
    expect(await screen.findByText(/passkey added/i)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /remove passkey/i }));
    expect(mocked.passkeys.remove).toHaveBeenCalledWith("new-cred");
    expect(await screen.findByText("Passkey removed.")).toBeInTheDocument();
  });
});

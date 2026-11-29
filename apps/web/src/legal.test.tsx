import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as ApiModule from "./api";
import { api } from "./api";
import { renderApp, testUser, video } from "./test/render";

vi.mock("./api", async (importOriginal) => {
  const mod = await importOriginal<typeof ApiModule>();
  const { deepMock } = await import("./test/apiMock");
  return { ...mod, api: deepMock(mod.api) };
});

const mocked = vi.mocked(api, { deep: true });

beforeEach(() => {
  mocked.config.mockResolvedValue({ turnstileSiteKey: null, contactEmail: "privacy@example.com" });
});

describe("privacy policy and terms", () => {
  it("are public and say what YouTube's policies require", async () => {
    mocked.me.mockRejectedValue(new Error("signed out"));
    renderApp("/privacy");
    expect(await screen.findByRole("heading", { name: "Privacy Policy" })).toBeInTheDocument();
    expect(screen.getByText(/uses YouTube API Services/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Google Privacy Policy" })).toHaveAttribute(
      "href",
      "https://policies.google.com/privacy",
    );
    expect(await screen.findByRole("link", { name: "privacy@example.com" })).toBeInTheDocument();

    await userEvent.setup().click(screen.getByRole("link", { name: "Terms" }));
    expect(await screen.findByRole("heading", { name: "Terms of Use" })).toBeInTheDocument();
    expect(screen.getByText(/agree to these terms and to be bound by the/)).toBeInTheDocument();
  });
});

describe("accounts that haven't agreed yet", () => {
  it("can still reach Settings to delete their account", async () => {
    mocked.me.mockResolvedValue({ ...testUser, termsAccepted: false });
    mocked.passkeys.list.mockResolvedValue([]);
    renderApp("/agree");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("link", { name: "delete your account" }));
    expect(await screen.findByRole("heading", { name: "Delete account" })).toBeInTheDocument();
  });

  it("are asked to agree before reaching the feed", async () => {
    mocked.me.mockResolvedValue({ ...testUser, termsAccepted: false });
    mocked.acceptTerms.mockResolvedValue({ ...testUser, termsAccepted: true });
    mocked.recordView.mockResolvedValue({
      day: "2026-06-01",
      limit: 50,
      viewedToday: 1,
      remaining: 49,
      limitReached: false,
    });
    mocked.feed.mockResolvedValue({
      day: "2026-06-01",
      limit: 50,
      viewedToday: 0,
      remaining: 50,
      limitReached: false,
      exhausted: false,
      quiet: false,
      items: [video("a")],
    });
    renderApp("/feed");
    const user = userEvent.setup();
    expect(await screen.findByRole("heading", { name: "Before you continue" })).toBeInTheDocument();
    expect(mocked.feed).not.toHaveBeenCalled();

    const button = screen.getByRole("button", { name: "Continue" });
    expect(button).toBeDisabled();
    await user.click(screen.getByRole("checkbox", { name: /I agree/ }));
    await user.click(button);
    expect(mocked.acceptTerms).toHaveBeenCalled();
    expect(await screen.findByRole("link", { name: /on YouTube/ })).toHaveAttribute(
      "href",
      "https://www.youtube.com/shorts/a",
    );
  });
});

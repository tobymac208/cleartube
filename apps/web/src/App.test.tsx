import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as ApiModule from "./api";
import { api, ApiError } from "./api";
import { renderApp, testUser, video } from "./test/render";

vi.mock("./api", async (importOriginal) => {
  const mod = await importOriginal<typeof ApiModule>();
  const { deepMock } = await import("./test/apiMock");
  return { ...mod, api: deepMock(mod.api) };
});

const mocked = vi.mocked(api, { deep: true });
const signedOut = () => mocked.me.mockRejectedValue(new ApiError(401, "Not signed in"));

beforeEach(() => {
  vi.resetAllMocks();
  mocked.config.mockResolvedValue({ turnstileSiteKey: null, contactEmail: null });
  mocked.passkeys.list.mockResolvedValue([]);
  mocked.recordView.mockResolvedValue({
    day: "2026-06-01",
    limit: 50,
    viewedToday: 1,
    remaining: 49,
    limitReached: false,
  });
});

describe("routing and auth guards", () => {
  it("sends signed-out visitors to the login page", async () => {
    signedOut();
    renderApp("/feed");
    expect(await screen.findByRole("heading", { name: "Welcome back" })).toBeInTheDocument();
  });

  it("sends new accounts without interests to onboarding", async () => {
    mocked.me.mockResolvedValue({ ...testUser, topics: [] });
    renderApp("/feed");
    expect(await screen.findByRole("heading", { name: /what are you into/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start watching" })).toBeDisabled();
  });

  it("skips the login page when already signed in", async () => {
    mocked.me.mockResolvedValue(testUser);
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
    renderApp("/login");
    expect(await screen.findByText("Reel a")).toBeInTheDocument();
  });
});

describe("login", () => {
  it("signs in and lands on the feed", async () => {
    signedOut();
    mocked.login.mockResolvedValue(testUser);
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
    renderApp("/login");
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("Email"), "ada@example.com");
    await user.type(screen.getByLabelText("Password"), "correct horse battery");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(mocked.login).toHaveBeenCalledWith({
      email: "ada@example.com",
      password: "correct horse battery",
    });
    expect(await screen.findByText("Reel a")).toBeInTheDocument();
  });

  it("shows the server's error message", async () => {
    signedOut();
    mocked.login.mockRejectedValue(new ApiError(401, "Incorrect email or password"));
    renderApp("/login");
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("Email"), "ada@example.com");
    await user.type(screen.getByLabelText("Password"), "wrong");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Incorrect email or password");
  });
});

describe("register", () => {
  it("validates on the client before calling the server", async () => {
    signedOut();
    renderApp("/register");
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("Name"), "Ada");
    await user.type(screen.getByLabelText("Email"), "ada@example.com");
    await user.type(screen.getByLabelText("Password"), "short");
    await user.click(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByText(/at least 15 characters$/)).toBeInTheDocument();
    expect(mocked.register).not.toHaveBeenCalled();
  });

  it("requires the confirmation to match and checks for the person's own name", async () => {
    signedOut();
    renderApp("/register");
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("Name"), "Ada Lovelace");
    await user.type(screen.getByLabelText("Email"), "ada@example.com");
    await user.type(screen.getByLabelText("Password"), "lovelace forever and ever");
    await user.type(screen.getByLabelText("Confirm password"), "something different here");
    await user.click(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByText(/don't include your name/i)).toBeInTheDocument();
    expect(screen.getByText("Passwords don't match")).toBeInTheDocument();
    expect(mocked.register).not.toHaveBeenCalled();
  });

  it("requires agreeing to the Terms and Privacy Policy", async () => {
    signedOut();
    renderApp("/register");
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("Name"), "Ada");
    await user.type(screen.getByLabelText("Email"), "ada@example.com");
    await user.type(screen.getByLabelText("Password"), "violet kettle orbit drum");
    await user.type(screen.getByLabelText("Confirm password"), "violet kettle orbit drum");
    await user.click(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByText(/agree to the Terms/)).toHaveAttribute(
      "id",
      "acceptTerms-error",
    );
    expect(screen.getByRole("checkbox", { name: /I agree/ })).toHaveAttribute(
      "aria-required",
      "true",
    );
    expect(screen.getByRole("checkbox", { name: /I agree/ })).toHaveAccessibleDescription(
      /agree to the Terms/,
    );
    expect(mocked.register).not.toHaveBeenCalled();
    for (const link of screen.getAllByRole("link", { name: "YouTube Terms of Service" })) {
      expect(link).toHaveAttribute("href", "https://www.youtube.com/t/terms");
    }
  });

  it("shows the server's breached-password message on the password field", async () => {
    signedOut();
    mocked.register.mockRejectedValue(
      new ApiError(400, "That password has appeared in a data breach", {
        details: [{ path: "password", message: "That password has appeared in a data breach" }],
      }),
    );
    renderApp("/register");
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("Name"), "Ada");
    await user.type(screen.getByLabelText("Email"), "ada@example.com");
    await user.type(screen.getByLabelText("Password"), "violet kettle orbit drum");
    await user.type(screen.getByLabelText("Confirm password"), "violet kettle orbit drum");
    await user.click(screen.getByRole("checkbox", { name: /I agree/ }));
    await user.click(screen.getByRole("button", { name: "Create account" }));
    // The confirmation stays in the browser; only the password is sent.
    expect(mocked.register).toHaveBeenCalledWith({
      displayName: "Ada",
      email: "ada@example.com",
      password: "violet kettle orbit drum",
      acceptTerms: true,
      timezone: expect.any(String),
    });
    const field = screen.getByLabelText("Password");
    expect(await screen.findByText(/data breach/)).toHaveAttribute("id", "password-error");
    expect(field).toHaveAttribute("aria-invalid", "true");
  });
});

describe("feed", () => {
  beforeEach(() => {
    mocked.me.mockResolvedValue(testUser);
  });

  it("shows one reel at a time, counts it, and advances", async () => {
    mocked.feed.mockResolvedValueOnce({
      day: "2026-06-01",
      limit: 50,
      viewedToday: 0,
      remaining: 50,
      limitReached: false,
      exhausted: false,
      quiet: false,
      items: [video("a"), video("b"), video("c")],
    });
    renderApp("/feed");
    expect(await screen.findByText("Reel a")).toBeInTheDocument();
    expect(screen.queryByText("Reel b")).not.toBeInTheDocument();
    await waitFor(() => expect(mocked.recordView).toHaveBeenCalledWith("a"));
    expect(screen.getByText("1 / 50 today")).toBeInTheDocument();

    await userEvent.setup().click(screen.getByRole("button", { name: /next reel/i }));
    expect(await screen.findByText("Reel b")).toBeInTheDocument();
    await waitFor(() => expect(mocked.recordView).toHaveBeenCalledWith("b"));
  });

  it("doesn't autoplay: the embed loads only after pressing play", async () => {
    mocked.feed.mockResolvedValue({
      day: "2026-06-01",
      limit: 50,
      viewedToday: 0,
      remaining: 50,
      limitReached: false,
      exhausted: false,
      quiet: false,
      items: [video("abc123"), video("x")],
    });
    const { container } = renderApp("/feed");
    await screen.findByText("Reel abc123");
    expect(container.querySelector("iframe")).toBeNull();
    await userEvent.setup().click(screen.getByRole("button", { name: /play reel abc123/i }));
    const iframe = container.querySelector("iframe");
    expect(iframe?.getAttribute("src")).toMatch(
      /^https:\/\/www\.youtube-nocookie\.com\/embed\/abc123\?/,
    );
    // Without a referrer, YouTube's player shows error 153.
    expect(iframe?.getAttribute("referrerpolicy")).toBe("strict-origin-when-cross-origin");
  });

  it("sends feedback", async () => {
    mocked.feed.mockResolvedValue({
      day: "2026-06-01",
      limit: 50,
      viewedToday: 0,
      remaining: 50,
      limitReached: false,
      exhausted: false,
      quiet: false,
      items: [video("a"), video("b")],
    });
    mocked.feedback.mockResolvedValue(undefined);
    renderApp("/feed");
    await screen.findByText("Reel a");
    const button = screen.getByRole("button", { name: /worth it/i });
    await userEvent.setup().click(button);
    expect(mocked.feedback).toHaveBeenCalledWith({ videoId: "a", value: 1 });
    expect(button).toHaveAttribute("aria-pressed", "true");
  });

  it("shows the done screen once the daily limit is reached", async () => {
    mocked.feed.mockResolvedValue({
      day: "2026-06-01",
      limit: 50,
      viewedToday: 50,
      remaining: 0,
      limitReached: true,
      exhausted: false,
      quiet: false,
      items: [],
    });
    mocked.today.mockResolvedValue({
      day: "2026-06-01",
      limit: 50,
      viewedToday: 50,
      remaining: 0,
      limitReached: true,
      helpful: 7,
      byTopic: [
        { topicId: "coding", count: 30 },
        { topicId: "cars", count: 20 },
      ],
    });
    renderApp("/feed");
    expect(await screen.findByRole("heading", { name: /done for today/i })).toBeInTheDocument();
    expect(await screen.findByText(/watched 50 reels/)).toHaveTextContent("found 7 worth it");
    expect(screen.getByText("Coding")).toBeInTheDocument();
  });

  it("finishes after the last reel of the day", async () => {
    mocked.feed.mockResolvedValue({
      day: "2026-06-01",
      limit: 50,
      viewedToday: 49,
      remaining: 1,
      limitReached: false,
      exhausted: false,
      quiet: false,
      items: [video("last")],
    });
    mocked.recordView.mockResolvedValue({
      day: "2026-06-01",
      limit: 50,
      viewedToday: 50,
      remaining: 0,
      limitReached: true,
    });
    mocked.today.mockResolvedValue({
      day: "2026-06-01",
      limit: 50,
      viewedToday: 50,
      remaining: 0,
      limitReached: true,
      helpful: 0,
      byTopic: [],
    });
    renderApp("/feed");
    const finish = await screen.findByRole("button", { name: "Finish for today" });
    expect(screen.getByText(/last reel for today/i)).toBeInTheDocument();
    await userEvent.setup().click(finish);
    expect(await screen.findByRole("heading", { name: /done for today/i })).toBeInTheDocument();
  });

  it("explains when nothing is left that passed the filter", async () => {
    mocked.feed.mockResolvedValue({
      day: "2026-06-01",
      limit: 50,
      viewedToday: 10,
      remaining: 40,
      limitReached: false,
      exhausted: true,
      quiet: false,
      items: [],
    });
    renderApp("/feed");
    expect(await screen.findByRole("heading", { name: /everything for now/i })).toBeInTheDocument();
  });
});

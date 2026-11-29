import { act, screen, waitFor } from "@testing-library/react";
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
const widget = { callback: (_t: string) => {}, renders: 0 };

beforeEach(() => {
  vi.resetAllMocks();
  mocked.config.mockResolvedValue({ turnstileSiteKey: "site-key-123", contactEmail: null });
  mocked.me.mockRejectedValue(new ApiError(401, "Not signed in"));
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
  widget.renders = 0;
  window.turnstile = {
    render: (_el, opts) => {
      widget.renders++;
      widget.callback = opts.callback;
      return `w${widget.renders}`;
    },
    reset: () => {},
    remove: () => {},
  };
});

/** jsdom doesn't fetch external scripts, so fire the Turnstile script's load event by hand. */
async function loadWidget() {
  const script = await waitFor(() => {
    const s = document.head.querySelector<HTMLScriptElement>(
      'script[src*="challenges.cloudflare.com"]',
    );
    if (!s) throw new Error("script not added yet");
    return s;
  });
  act(() => {
    script.dispatchEvent(new Event("load"));
  });
  await waitFor(() => expect(widget.renders).toBeGreaterThan(0));
}

async function fillRegister() {
  const user = userEvent.setup();
  await user.type(await screen.findByLabelText("Name"), "Ada");
  await user.type(screen.getByLabelText("Email"), "ada@example.com");
  await user.type(screen.getByLabelText("Password"), "violet kettle orbit drum");
  await user.type(screen.getByLabelText("Confirm password"), "violet kettle orbit drum");
  await user.click(screen.getByRole("checkbox", { name: /I agree/ }));
  return user;
}

describe("sign-up bot defences", () => {
  it("hide the honeypot from people and screen readers", async () => {
    renderApp("/register");
    await screen.findByLabelText("Name");
    const hp = document.querySelector<HTMLInputElement>('input[name="website"]')!;
    expect(hp).toBeTruthy();
    expect(hp.tabIndex).toBe(-1);
    expect(hp.closest("[aria-hidden='true']")).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: "Website" })).toBeNull(); // not in the accessibility tree
  });

  it("require the Turnstile check, send its token, and reset it after a failure", async () => {
    renderApp("/register");
    await loadWidget();
    const user = await fillRegister();

    await user.click(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByText("Please complete the security check")).toBeInTheDocument();
    expect(mocked.register).not.toHaveBeenCalled();

    act(() => widget.callback("token-abc"));
    mocked.register.mockRejectedValueOnce(
      new ApiError(400, "Please complete the security check and try again"),
    );
    await user.click(screen.getByRole("button", { name: "Create account" }));
    expect(mocked.register).toHaveBeenCalledWith(
      expect.objectContaining({ captchaToken: "token-abc" }),
    );
    // Tokens are single-use, so the widget is rendered afresh.
    await waitFor(() => expect(widget.renders).toBe(2));

    act(() => widget.callback("token-def"));
    mocked.register.mockResolvedValueOnce(testUser);
    await user.click(screen.getByRole("button", { name: "Create account" }));
    expect(mocked.register).toHaveBeenLastCalledWith(
      expect.objectContaining({ captchaToken: "token-def" }),
    );
  });

  it("protect forgot password too", async () => {
    mocked.forgotPassword.mockResolvedValue({
      message: "If an account exists for that email, we've sent a reset link.",
    });
    renderApp("/forgot-password");
    await loadWidget();
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("Email"), "ada@example.com");
    act(() => widget.callback("token-xyz"));
    await user.click(screen.getByRole("button", { name: "Send reset link" }));
    expect(mocked.forgotPassword).toHaveBeenCalledWith({
      email: "ada@example.com",
      captchaToken: "token-xyz",
    });
  });
});

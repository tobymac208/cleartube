import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import type * as ApiModule from "./api";
import { api, ApiError } from "./api";
import { renderApp } from "./test/render";

vi.mock("./api", async (importOriginal) => {
  const mod = await importOriginal<typeof ApiModule>();
  const { deepMock } = await import("./test/apiMock");
  return { ...mod, api: deepMock(mod.api) };
});

const mocked = vi.mocked(api, { deep: true });

beforeEach(() => {
  vi.resetAllMocks();
  mocked.me.mockRejectedValue(new ApiError(401, "Not signed in"));
});

it("retries loading the bot-check config after a failure instead of disabling it for good", async () => {
  mocked.config
    .mockRejectedValueOnce(new Error("network blip"))
    .mockResolvedValue({ turnstileSiteKey: "site-key-123", contactEmail: null });
  mocked.register.mockRejectedValue(
    new ApiError(400, "Please complete the security check and try again"),
  );
  renderApp("/register");
  const user = userEvent.setup();
  await user.type(await screen.findByLabelText("Name"), "Ada");
  await user.type(screen.getByLabelText("Email"), "ada@example.com");
  await user.type(screen.getByLabelText("Password"), "violet kettle orbit drum");
  await user.type(screen.getByLabelText("Confirm password"), "violet kettle orbit drum");
  await user.click(screen.getByRole("checkbox", { name: /I agree/ }));
  await user.click(screen.getByRole("button", { name: "Create account" }));

  // The server rejected the unchecked sign-up; the config is fetched again and the
  // Turnstile script is requested, so the person can complete the check.
  await waitFor(() => expect(mocked.config).toHaveBeenCalledTimes(2));
  await waitFor(() =>
    expect(document.head.querySelector('script[src*="challenges.cloudflare.com"]')).not.toBeNull(),
  );
});

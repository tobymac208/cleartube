import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as ApiModule from "./api";
import { api } from "./api";
import { renderApp, testUser } from "./test/render";

vi.mock("./api", async (importOriginal) => {
  const mod = await importOriginal<typeof ApiModule>();
  const { deepMock } = await import("./test/apiMock");
  return { ...mod, api: deepMock(mod.api) };
});

const mocked = vi.mocked(api, { deep: true });

beforeEach(() => {
  vi.resetAllMocks();
  mocked.config.mockResolvedValue({ turnstileSiteKey: null, contactEmail: null });
  mocked.passkeys.list.mockResolvedValue([]);
  mocked.admin.stats.mockResolvedValue({
    quota: { used: 303, budget: 10000, source: "youtube" },
    users: 4,
    videos: 459,
    openReports: 1,
  });
  mocked.admin.reports.mockResolvedValue([
    {
      videoId: "vid1",
      count: 2,
      lastReportedAt: 0,
      title: "Insane trick",
      channelTitle: "Chan",
      topicId: "coding",
      reasons: [{ reason: "clickbait", n: 2 }],
      notes: ["misleading"],
    },
  ]);
  mocked.admin.terms.mockResolvedValue(["giveaway"]);
});

describe("admin page", () => {
  it("is hidden from people who aren't admins", async () => {
    mocked.me.mockResolvedValue(testUser);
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
    renderApp("/admin");
    expect(await screen.findByText(/everything for now/i)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Admin" })).toBeNull();
  });

  it("shows stats, the report queue and filter terms, and acts on them", async () => {
    mocked.me.mockResolvedValue({ ...testUser, isAdmin: true });
    mocked.admin.decide.mockResolvedValue(undefined);
    mocked.admin.addTerm.mockResolvedValue(undefined);
    renderApp("/admin");
    expect(await screen.findByText("303 / 10,000")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Admin" })).toBeInTheDocument();
    expect(screen.getByText("Insane trick")).toBeInTheDocument();
    expect(screen.getByText(/clickbait ×2/)).toBeInTheDocument();
    expect(screen.getByText("“misleading”")).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Remove for everyone" }));
    expect(mocked.admin.decide).toHaveBeenCalledWith("vid1", "removed");
    await waitFor(() => expect(mocked.admin.reports).toHaveBeenCalledTimes(2)); // reloaded

    await user.type(screen.getByLabelText("Term to block for everyone"), "crypto");
    await user.click(screen.getByRole("button", { name: "Add" }));
    expect(mocked.admin.addTerm).toHaveBeenCalledWith("crypto");
  });
});

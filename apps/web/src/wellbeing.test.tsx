import type { FeedResponse } from "@cleartube/shared";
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

function feed(overrides: Partial<FeedResponse> = {}): FeedResponse {
  return {
    day: "2026-06-01",
    limit: 50,
    viewedToday: 0,
    remaining: 50,
    limitReached: false,
    exhausted: false,
    quiet: false,
    items: [video("a"), video("b"), video("c")],
    ...overrides,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocked.config.mockResolvedValue({ turnstileSiteKey: null, contactEmail: null });
  mocked.passkeys.list.mockResolvedValue([]);
  mocked.me.mockResolvedValue(testUser);
});

describe("why am I seeing this", () => {
  it("explains the topic and links to the filter page", async () => {
    mocked.feed.mockResolvedValue(feed());
    mocked.recordView.mockResolvedValue({ ...feed(), viewedToday: 1, remaining: 49 });
    renderApp("/feed");
    const user = userEvent.setup();
    await user.click(await screen.findByText("Why am I seeing this?"));
    expect(screen.getByText("Coding", { selector: "strong" })).toBeInTheDocument();
    await user.click(screen.getByRole("link", { name: "How the filter works" }));
    expect(
      await screen.findByRole("heading", { name: "How the filter works" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/“election”/)).toBeInTheDocument();
  });
});

describe("report a reel", () => {
  it("sends the chosen reason and note", async () => {
    mocked.feed.mockResolvedValue(feed());
    mocked.recordView.mockResolvedValue({ ...feed(), viewedToday: 1, remaining: 49 });
    mocked.report.mockResolvedValue(undefined);
    renderApp("/feed");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Report this reel" }));
    await user.click(screen.getByLabelText("Outrage or drama"));
    await user.type(screen.getByLabelText(/anything to add/i), "a pile-on");
    await user.click(screen.getByRole("button", { name: "Send report" }));
    expect(mocked.report).toHaveBeenCalledWith({
      videoId: "a",
      reason: "outrage",
      note: "a pile-on",
    });
    expect(await screen.findByText(/thanks/i)).toBeInTheDocument();
  });
});

describe("reels hidden while queued", () => {
  it("skips a reel the server says was removed", async () => {
    mocked.feed.mockResolvedValue(feed());
    mocked.recordView.mockImplementation(async (id: string) => {
      if (id === "a") throw new ApiError(410, "This reel has been removed", { hidden: true });
      return { ...feed(), viewedToday: 1, remaining: 49 };
    });
    renderApp("/feed");
    expect(await screen.findByText("Reel b")).toBeInTheDocument();
    expect(screen.queryByText("Reel a")).toBeNull();
  });
});

describe("quiet hours", () => {
  it("shows a resting screen instead of reels", async () => {
    mocked.me.mockResolvedValue({ ...testUser, quietHours: { start: "22:00", end: "07:00" } });
    mocked.feed.mockResolvedValue(feed({ quiet: true, items: [] }));
    renderApp("/feed");
    expect(await screen.findByRole("heading", { name: "Quiet hours" })).toBeInTheDocument();
    expect(screen.getByText(/resting until 07:00/)).toBeInTheDocument();
  });
});

describe("break prompt", () => {
  it("pauses every N reels and continues on request", async () => {
    mocked.me.mockResolvedValue({ ...testUser, breakEvery: 10 });
    mocked.feed.mockResolvedValue(feed({ viewedToday: 9, remaining: 41 }));
    mocked.recordView.mockResolvedValue({ ...feed(), viewedToday: 10, remaining: 40 });
    renderApp("/feed");
    const user = userEvent.setup();
    await screen.findByText("Reel a");
    await waitFor(() => expect(screen.getByText("10 / 50 today")).toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: /next reel/i }));
    expect(await screen.findByRole("heading", { name: /breather/i })).toBeInTheDocument();
    expect(screen.getByText(/watched 10 reels today/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Keep going" }));
    expect(await screen.findByText("Reel b")).toBeInTheDocument();
  });

  it("still prompts when the count jumps past a boundary", async () => {
    mocked.me.mockResolvedValue({ ...testUser, breakEvery: 10 });
    mocked.feed.mockResolvedValue(feed({ viewedToday: 9, remaining: 41 }));
    // Watching on another device meanwhile: the count skips straight past 10.
    mocked.recordView.mockResolvedValue({ ...feed(), viewedToday: 11, remaining: 39 });
    renderApp("/feed");
    const user = userEvent.setup();
    await waitFor(() => expect(screen.getByText("11 / 50 today")).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: /next reel/i }));
    expect(await screen.findByText(/watched 10 reels today/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Keep going" }));
    expect(await screen.findByText("Reel b")).toBeInTheDocument();
    // The same boundary doesn't prompt again.
    await user.click(screen.getByRole("button", { name: /next reel/i }));
    expect(await screen.findByText("Reel c")).toBeInTheDocument();
  });

  it("doesn't prompt for a boundary already passed when the page opened", async () => {
    mocked.me.mockResolvedValue({ ...testUser, breakEvery: 10 });
    mocked.feed.mockResolvedValue(feed({ viewedToday: 12, remaining: 38 }));
    mocked.recordView.mockResolvedValue({ ...feed(), viewedToday: 13, remaining: 37 });
    renderApp("/feed");
    const user = userEvent.setup();
    await waitFor(() => expect(screen.getByText("13 / 50 today")).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: /next reel/i }));
    expect(await screen.findByText("Reel b")).toBeInTheDocument();
  });

  it("never interrupts when turned off", async () => {
    mocked.me.mockResolvedValue({ ...testUser, breakEvery: 0 });
    mocked.feed.mockResolvedValue(feed({ viewedToday: 9 }));
    mocked.recordView.mockResolvedValue({ ...feed(), viewedToday: 10, remaining: 40 });
    renderApp("/feed");
    const user = userEvent.setup();
    await waitFor(() => expect(screen.getByText("10 / 50 today")).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: /next reel/i }));
    expect(await screen.findByText("Reel b")).toBeInTheDocument();
  });
});

describe("weekly reflection", () => {
  it("summarises the week and links worth-it reels", async () => {
    mocked.week.mockResolvedValue({
      days: [
        { day: "2026-05-26", count: 0 },
        { day: "2026-05-27", count: 12 },
        { day: "2026-05-28", count: 0 },
        { day: "2026-05-29", count: 30 },
        { day: "2026-05-30", count: 0 },
        { day: "2026-05-31", count: 0 },
        { day: "2026-06-01", count: 8 },
      ],
      total: 50,
      activeDays: 3,
      helpful: 1,
      byTopic: [{ topicId: "cars", count: 50 }],
      worthIt: [
        { id: "abc", title: "How a clutch works", channelTitle: "Garage", topicId: "cars" },
      ],
    });
    renderApp("/week");
    expect(await screen.findByText("50 reels over 3 days, 1 worth it.")).toBeInTheDocument();
    expect(screen.getByText("Cars")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "How a clutch works" })).toHaveAttribute(
      "href",
      "https://www.youtube.com/shorts/abc",
    );
  });
});

describe("wellbeing settings", () => {
  it("saves quiet hours and break interval", async () => {
    mocked.updateSettings.mockImplementation(async (s) => ({ ...testUser, ...s }) as never);
    renderApp("/settings");
    const user = userEvent.setup();
    await user.click(await screen.findByLabelText(/quiet hours/i));
    await user.selectOptions(screen.getByLabelText("Suggest a break"), "20");
    await user.click(screen.getByRole("button", { name: "Save wellbeing settings" }));
    expect(mocked.updateSettings).toHaveBeenCalledWith({
      quietHours: { start: "22:00", end: "07:00" },
      breakEvery: 20,
    });
  });

  it("adds and removes blocked words", async () => {
    mocked.updateSettings.mockImplementation(async (s) => ({ ...testUser, ...s }) as never);
    renderApp("/settings");
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("Word to block"), " Crypto ");
    await user.click(screen.getByRole("button", { name: "Block" }));
    expect(mocked.updateSettings).toHaveBeenCalledWith({ blockedWords: ["crypto"] });
    await user.click(await screen.findByRole("button", { name: "Unblock crypto" }));
    expect(mocked.updateSettings).toHaveBeenLastCalledWith({ blockedWords: [] });
  });
});

import type { User, Video } from "@cleartube/shared";
import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { App } from "../App";
import { AuthProvider } from "../auth";

export const testUser: User = {
  id: 1,
  email: "ada@example.com",
  emailVerified: true,
  isAdmin: false,
  pendingEmail: null,
  displayName: "Ada",
  timezone: "UTC",
  dailyLimit: 50,
  pendingDailyLimit: null,
  quietHours: null,
  breakEvery: 15,
  blockedWords: [],
  topics: ["coding", "cars"],
  termsAccepted: true,
};

export function video(id: string, overrides: Partial<Video> = {}): Video {
  return {
    id,
    topicId: "coding",
    title: `Reel ${id}`,
    channelTitle: "Chan",
    thumbnailUrl: "",
    durationSeconds: 42,
    publishedAt: null,
    demo: false,
    ...overrides,
  };
}

export function renderApp(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider>
        <App />
      </AuthProvider>
    </MemoryRouter>,
  );
}

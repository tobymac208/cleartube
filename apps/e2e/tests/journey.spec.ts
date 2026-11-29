import { expect, test, type Page } from "@playwright/test";

const PASSWORD = "correct horse battery";
const TOPICS = ["Coding", "Cars", "Martial arts", "Electronics", "Science"];

async function signUp(page: Page, email: string) {
  await page.goto("/register");
  await page.getByLabel("Name").fill("E2E");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Confirm password").fill(PASSWORD);
  await page.getByRole("checkbox", { name: /I agree/ }).check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: /what are you into/i })).toBeVisible();
}

test("signed-out visitors are sent to sign in", async ({ page }) => {
  await page.goto("/feed");
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
});

test("pages are served with a strict content security policy", async ({ page }) => {
  const res = await page.goto("/login");
  const csp = res?.headers()["content-security-policy"] ?? "";
  expect(csp).toContain("default-src 'self'");
  expect(csp).toContain("frame-src https://www.youtube-nocookie.com");
});

test("full journey: sign up, choose interests, watch to the daily limit, sign back in", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const email = `e2e-${Date.now()}@example.com`;
  await signUp(page, email);

  for (const topic of TOPICS) await page.getByRole("button", { name: topic }).click();
  await page.getByRole("button", { name: "Start watching" }).click();

  // One reel at a time, counted against the limit; nothing autoplays.
  await expect(page.getByText("Demo reel")).toBeVisible();
  await expect(page.locator("iframe")).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Email verification" })).toBeVisible();

  for (let n = 1; n <= 50; n++) {
    await expect(page.getByText(`${n} / 50 today`)).toBeVisible();
    if (n === 50) {
      await expect(page.getByText(/last reel for today/i)).toBeVisible();
      await page.getByRole("button", { name: "Finish for today" }).click();
      break;
    }
    await page.getByRole("button", { name: /next reel/i }).click();
    // The default break prompt appears every 15 reels.
    if (n % 15 === 0) {
      await expect(page.getByRole("heading", { name: /breather/i })).toBeVisible();
      await page.getByRole("button", { name: "Keep going" }).click();
    }
  }

  await expect(page.getByRole("heading", { name: /done for today/i })).toBeVisible();
  await expect(page.getByText(/you watched 50 reels/i)).toBeVisible();

  await page.getByRole("link", { name: "This week" }).click();
  await expect(page.getByText(/^50 reels over 1 day/)).toBeVisible();

  // The limit survives signing out and back in.
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: /done for today/i })).toBeVisible();
});

test("forgot password gives the same answer for any address", async ({ page }) => {
  await page.goto("/login");
  await page.getByRole("link", { name: /forgot your password/i }).click();
  // Wait for the new page: the sign-in page also has an "Email" field.
  await expect(page.getByRole("heading", { name: "Reset your password" })).toBeVisible();
  await page.getByLabel("Email").fill("nobody@example.com");
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByRole("status")).toContainText(/if an account exists/i);
});

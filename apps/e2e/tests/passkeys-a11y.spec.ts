import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const PASSWORD = "correct horse battery";

async function signUpWithTopic(page: Page, email: string) {
  await page.goto("/register");
  await page.getByLabel("Name").fill("E2E");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Confirm password").fill(PASSWORD);
  await page.getByRole("checkbox", { name: /I agree/ }).check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: /what are you into/i })).toBeVisible();
  await page.getByRole("button", { name: "Coding" }).click();
  await page.getByRole("button", { name: "Start watching" }).click();
  await expect(page.getByText("Demo reel")).toBeVisible();
}

/** WCAG 2.2 A/AA checks with axe. Fails with a readable list of violations. */
async function expectAccessible(page: Page, name: string) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  const summary = violations.map(
    (v) =>
      `${v.id} (${v.impact}): ${v.help} — ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`,
  );
  expect(summary, `accessibility violations on ${name}`).toEqual([]);
}

test("passkeys: add one in settings, then sign in with it (real WebAuthn, virtual authenticator)", async ({
  page,
}) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });

  await signUpWithTopic(page, `passkey-${Date.now()}@example.com`);
  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Add a passkey" }).click();
  await expect(page.getByText(/passkey added/i)).toBeVisible();
  await expect(page.getByText(/🔑 Linux computer|🔑 \w/)).toBeVisible();

  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
  await page.getByRole("button", { name: /sign in with a passkey/i }).click();
  await expect(page.getByText("Demo reel")).toBeVisible();
});

test("the app is installable: manifest, icons and service worker are served", async ({
  page,
  request,
}) => {
  await page.goto("/login");
  const href = await page.locator('link[rel="manifest"]').getAttribute("href");
  const manifest = await (await request.get(href!)).json();
  expect(manifest).toMatchObject({ name: "ClearTube", display: "standalone", start_url: "/feed" });
  for (const icon of manifest.icons as { src: string }[]) {
    expect((await request.get(icon.src)).ok(), icon.src).toBe(true);
  }
  await expect
    .poll(() =>
      page.evaluate(
        async () => (await navigator.serviceWorker.getRegistration())?.active?.scriptURL,
      ),
    )
    .toContain("/sw.js");
  // The API is never cached by the service worker.
  expect(await (await request.get("/sw.js")).text()).toContain('startsWith("/api/")');
});

test("main pages pass automated WCAG 2.2 AA checks", async ({ page }) => {
  for (const path of ["/login", "/register", "/forgot-password", "/privacy", "/terms"]) {
    await page.goto(path);
    await expect(page.locator("main h1")).toBeVisible();
    await expectAccessible(page, path);
  }

  await signUpWithTopic(page, `a11y-${Date.now()}@example.com`);
  await expectAccessible(page, "/feed");
  for (const [link, heading] of [
    ["This week", "Your week"],
    ["Settings", "Settings"],
  ] as const) {
    await page.getByRole("link", { name: link }).click();
    await expect(page.getByRole("heading", { name: heading, level: 1 })).toBeVisible();
    await expectAccessible(page, link);
  }
  await page.goto("/filter");
  await expect(page.getByRole("heading", { name: "How the filter works" })).toBeVisible();
  await expectAccessible(page, "/filter");
});

test("keyboard users can skip to content, and navigation moves focus and updates the title", async ({
  page,
}) => {
  await signUpWithTopic(page, `kbd-${Date.now()}@example.com`);
  // The skip link is the first stop on a fresh page load.
  await page.reload();
  await expect(page.getByText("Demo reel")).toBeVisible();
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Skip to content" });
  await expect(skip).toBeFocused();

  await page.getByRole("link", { name: "Settings" }).click();
  await expect(page).toHaveTitle("Settings · ClearTube");
  await expect(page.locator("main")).toBeFocused();
});

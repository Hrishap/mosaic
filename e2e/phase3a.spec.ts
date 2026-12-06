import { expect, test, type Page } from "@playwright/test";

const open = async (page: Page, scene: string) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/?scene=${scene}`);
  await page.waitForFunction(() => "__session" in window);
};
const screen = (page: Page, phase: string) => page.getByTestId(`session-${phase}`);

test("boot scene: progress named, Skip animation focused, desktop unreachable", async ({ page }) => {
  await open(page, "boot");
  await expect(screen(page, "boot")).toBeVisible();
  await expect(page.getByRole("progressbar", { name: "Starting MOSAIC" })).toHaveAttribute("aria-valuenow", "3");
  await expect(page.getByRole("button", { name: "Skip animation" })).toBeFocused();
  await expect(page.getByText("Prototype startup · simulated")).toBeVisible();
  await expect(page.getByTestId("session-gate")).toHaveAttribute("inert", "");
  for (let i = 0; i < 6; i++) await page.keyboard.press("Tab");
  expect(await page.evaluate(() => !!document.activeElement?.closest('[data-testid="session-gate"]'))).toBe(false);
});

test("desktop shortcuts do nothing while a session screen is up", async ({ page }) => {
  await open(page, "boot");
  await page.keyboard.press("Control+k");
  await page.keyboard.press("Control+Space");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { __shell: { getState(): { layer: string | null } } }).__shell.getState().layer)).toBeNull();
});

test("Startup options opens recovery; Skip animation goes on to sign-in", async ({ page }) => {
  await open(page, "boot");
  await page.getByRole("button", { name: "Skip animation" }).press("Enter");
  await expect(screen(page, "login")).toBeVisible();
  await open(page, "boot");
  await page.getByRole("button", { name: "Startup options" }).click();
  await expect(screen(page, "recovery")).toBeVisible();
});

test("motion off: the boot runs on shorter steps and the marks show at once", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("mosaic.system.v1", JSON.stringify({ v: 1, motion: "off" })));
  await open(page, "startup");
  await expect(page.locator("svg[data-still]")).toHaveCount(1);
  await expect(screen(page, "setup")).toBeVisible({ timeout: 4000 });
});

test("the plain desktop still opens first", async ({ page }) => {
  await open(page, "work");
  await expect(page.getByTestId("session-gate")).not.toHaveAttribute("inert", "");
  await expect(page.getByTestId("desktop")).toBeVisible();
});

test("first boot to desktop by keyboard: setup previews live, finishes once, reload goes to sign-in", async ({ page }) => {
  await open(page, "startup");
  await page.getByRole("button", { name: "Skip animation" }).press("Enter");
  await expect(screen(page, "setup")).toBeVisible();
  const getStarted = page.getByRole("button", { name: "Get started" });
  await expect(getStarted).toBeFocused();
  await page.getByRole("button", { name: "Learn more" }).click();
  await expect(page.getByText("Snapshots save layout and context.")).toBeVisible();
  await getStarted.press("Enter");

  // An empty profile cannot continue.
  await page.getByRole("button", { name: "Continue" }).press("Enter");
  await expect(page.getByRole("status").filter({ hasText: "Fix the highlighted fields to continue." })).toBeVisible();
  await expect(page.getByRole("alert").first()).toContainText("Enter the name shown on this computer.");
  await expect(page.getByRole("button", { name: /Personalize/ })).toBeDisabled();

  await page.getByLabel("Display name").fill("Ana Test");
  await expect(page.getByLabel("Username")).toHaveValue("ana");
  await page.getByLabel("Password", { exact: true }).fill("abcdefgh");
  await page.getByLabel("Repeat password").fill("abcdefgh");
  await page.getByLabel("Repeat password").press("Enter");

  // Look: every change shows at once.
  await expect(page.getByRole("heading", { name: "Make it yours" })).toBeFocused();
  await page.getByRole("button", { name: "Light", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.getByRole("button", { name: "125%" }).click();
  await expect(page.getByText("Preview of scale 125% in light appearance.")).toBeVisible();
  await page.getByRole("button", { name: "Continue" }).click();

  await page.getByRole("radio", { name: /Cloud AI with approval/ }).click();
  await expect(page.getByRole("radio", { name: /Cloud AI with approval/ })).toHaveAttribute("aria-checked", "true");
  await page.getByRole("button", { name: "Claude" }).click();
  await expect(page.getByText("Preferred · not connected")).toBeVisible();
  await page.getByRole("button", { name: "Continue" }).click();

  await expect(page.getByRole("checkbox", { name: /~\/\.ssh/ })).toBeDisabled();
  await page.getByRole("checkbox", { name: /~\/Notes/ }).click();
  await page.getByRole("button", { name: "Continue" }).click();

  await expect(page.getByText("/home/ana · password chosen, not stored")).toBeVisible();
  await page.getByRole("button", { name: "Finish setup" }).dblclick();
  await expect(page.getByTestId("desktop")).toBeVisible();
  await expect(page.getByTestId("session-setup")).toHaveCount(0);
  await expect(page.getByText("Welcome, Ana Test")).toBeVisible();
  const done = await page.evaluate(() => (window as unknown as { __history: { getState(): { entries: { title: string }[] } } }).__history.getState().entries.filter((e) => e.title === "Finished first-time setup").length);
  expect(done).toBe(1);
  const saved = await page.evaluate(() => localStorage.getItem("mosaic.setup.v1") ?? "");
  expect(saved).toContain('"done":true');
  expect(saved).not.toContain("abcdefgh");

  await page.goto("/?scene=startup");
  await page.waitForFunction(() => "__session" in window);
  await expect(screen(page, "login")).toBeVisible();
});

test("leaving setup unfinished puts the previewed look back", async ({ page }) => {
  await open(page, "look");
  await page.getByRole("button", { name: "Light", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.evaluate(() => (window as unknown as { __session: { getState(): { recover(a: string): void } } }).__session.getState().recover("restart"));
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});

test("review blocks finishing without a profile", async ({ page }) => {
  await open(page, "setupreview");
  await page.getByRole("button", { name: "Edit profile" }).click();
  await expect(page.getByRole("heading", { name: "Create your profile" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Save and return to review" })).toBeVisible();
});

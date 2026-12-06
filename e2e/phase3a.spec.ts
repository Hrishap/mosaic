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

import { expect, test, type Page } from "@playwright/test";

// The agent workspace. All of it is simulated.
type Hooks = {
  __agents: { getState(): { openSession(id: string): void; edit(p: object): void; savePrefs(): void } };
  __scheduler: { manual(): void };
};
const win = (page: Page, app: string) => page.getByTestId(`win-${app}`);
const APPS = ["project", "agent", "git", "session", "code", "web"];

async function boot(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.waitForFunction(() => "__agents" in window);
  await page.evaluate(() => (window as unknown as Hooks).__scheduler.manual());
}
async function startFromHub(page: Page) {
  await page.getByRole("navigation", { name: "Spine" }).getByRole("button", { name: /Agent Hub/ }).click();
  const hub = win(page, "hub");
  await hub.getByRole("button", { name: "New session" }).first().click();
  await hub.getByRole("button", { name: "Start Session" }).click();
}

test("a started session arranges the workspace; undo restores the earlier layout", async ({ page }) => {
  await boot(page);
  const before = await win(page, "code").boundingBox();
  await startFromHub(page);
  for (const app of APPS) await expect(win(page, app)).toBeVisible();
  await expect(win(page, "agent").locator("[data-wintab]")).toContainText("Claude Code · ");
  await expect(win(page, "session").locator("[data-wintab]")).toContainText("Running");
  await expect(win(page, "git").locator("[data-wintab]")).toContainText("changes · DevPulse");

  // While it shows the session's file, the Code window offers the AI nothing.
  await win(page, "code").locator("[data-wintab]").click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: /Ask MOSAIC AI/ })).toHaveCount(0);
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Arrange windows" }).click();
  await page.getByRole("button", { name: "Undo last arrangement" }).click();
  await expect(win(page, "project")).toHaveCount(0);
  await expect.poll(() => win(page, "code").boundingBox()).toEqual(before);
});

test("View changes from the Session manager raises Changes", async ({ page }) => {
  await boot(page);
  await startFromHub(page);
  await page.getByRole("navigation", { name: "Spine" }).getByRole("button", { name: /Agent Hub/ }).click();
  const hub = win(page, "hub");
  await hub.getByRole("navigation", { name: "Agent Hub sections" }).getByRole("button", { name: /^Sessions/ }).click();
  await hub.getByRole("button", { name: "View changes" }).click();
  await expect(win(page, "git")).toBeVisible();
  await expect(win(page, "hub")).toBeHidden();
  await expect(win(page, "git").locator("[data-wintab]")).toHaveAttribute("data-active", "true");
});

test("with the arrangement off, the terminal offers to open beside the editor", async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    const a = (window as unknown as Hooks).__agents.getState;
    a().edit({ layout: false });
    a().savePrefs();
  });
  await startFromHub(page);
  await expect(win(page, "project")).toHaveCount(0);
  await win(page, "agent").getByRole("button", { name: "Open beside editor" }).click();
  for (const app of APPS) await expect(win(page, app)).toBeVisible();
  await win(page, "agent").getByRole("button", { name: "+ New session" }).click();
  await expect(win(page, "hub").getByRole("heading", { name: "New session" })).toBeVisible();
});

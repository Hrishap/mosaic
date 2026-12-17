import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

type Hooks = {
  __shell: { setState(s: object): void };
  __agents: { setState(s: object): void; getState(): { st: object; share: object } };
  __scheduler: { manual(): void; step(ms: number): void };
};

const open = async (page: Page, scene = "") => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(scene ? `/?scene=${scene}` : "/");
  await page.waitForFunction(() => "__rooms" in window);
};
const win = (page: Page) => page.getByTestId("win-room");
const sheet = (page: Page) => page.getByRole("alertdialog");
const focusKept = (page: Page) => expect.poll(() => page.evaluate(() => document.activeElement !== document.body)).toBe(true);
const press = async (page: Page, name: string | RegExp, scope = win(page)) => {
  await scope.getByRole("button", { name }).first().focus();
  await page.keyboard.press("Enter");
  await focusKept(page);
};
const step = (page: Page, ms: number) => page.evaluate((n) => (window as unknown as Hooks).__scheduler.step(n), ms);

test("keyboard only: start, wait, approve once, deny, pause and resume", async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    const w = window as unknown as Hooks;
    w.__agents.setState({ st: { ...w.__agents.getState().st, codex: "ready" }, share: { ...w.__agents.getState().share, codex: true } });
    w.__scheduler.manual();
  });
  await page.getByRole("button", { name: "Agent Hub", exact: true }).focus();
  await page.keyboard.press("Enter");
  const hub = page.getByTestId("win-hub");
  await hub.getByRole("button", { name: "Agent Rooms", exact: true }).focus();
  await page.keyboard.press("Enter");
  await hub.getByRole("button", { name: "Create new room" }).focus();
  await page.keyboard.press("Enter");
  for (const next of ["name the room", "select agents", "assign tasks", "configure isolation", "review and start"]) await press(page, `Next: ${next}`);
  await press(page, "Start Agent Room");
  await step(page, 60_000);
  const status = win(page).locator("header").getByRole("status");
  await expect(status).toHaveText("Approval required");
  const asks = win(page).getByRole("button", { name: "Review request" });
  const before = await asks.count();

  await press(page, "Review request");
  await expect(sheet(page).getByRole("button", { name: "Decide later" })).toBeFocused();
  await page.keyboard.press("Enter"); // Enter never approves
  await expect(sheet(page)).toHaveCount(0);
  await expect(asks).toHaveCount(before);

  await press(page, "Review request");
  await press(page, "Allow once", sheet(page));
  await expect(asks).toHaveCount(before - 2); // its card and its "Needs you" row

  await press(page, "Review request");
  await press(page, "Deny", sheet(page));
  await expect(asks).toHaveCount(before - 4);

  await press(page, "Agent tracks");
  await press(page, /^Pause Claude Code/);
  await expect(win(page).getByRole("button", { name: /^Resume Claude Code/ })).toBeVisible();
  await press(page, /^Resume Claude Code/);
  await expect(win(page).getByRole("button", { name: /^Pause Claude Code/ })).toBeVisible();
  await press(page, /^Open session Claude Code/);
  await expect(win(page).getByRole("log", { name: "Session output" })).toContainText("allowed once by you");
  await expect(page.locator("input[type=password]")).toHaveCount(0);
});

const SCENES = [
  ["room", "NEEDS YOU"],
  ["roomtracks", "Working copy"],
  ["roomtasks", "A task with a prerequisite stays queued"],
  ["roomcopies", "No Git worktree, branch or commit was created"],
  ["approval", "Its lane is paused."],
] as const;

for (const [scene, text] of SCENES)
  test(`?scene=${scene} shows its screen`, async ({ page }) => {
    await open(page, scene);
    await expect(scene === "approval" ? sheet(page) : win(page)).toContainText(text);
    await expect(win(page).locator("h1").first()).toContainText("DevPulse /");
  });

for (const theme of ["dark", "light"] as const)
  for (const [scene] of SCENES)
    test(`axe: ${scene} ${theme}`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await open(page, scene);
      await page.evaluate((t) => (window as unknown as Hooks).__shell.setState({ themeOverride: t }), theme);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await expect(win(page).locator("h1").first()).toBeVisible();
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    });

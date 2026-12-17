import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

type Hooks = { __shell: { setState(s: object): void }; __agents: { setState(s: object): void; getState(): { st: object; share: object } } };

const open = async (page: Page, scene = "") => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(scene ? `/?scene=${scene}` : "/");
  await page.waitForFunction(() => "__rooms" in window);
};
const win = (page: Page) => page.getByTestId("win-room");
const press = async (page: Page, name: string | RegExp) => {
  await win(page).getByRole("button", { name }).first().focus();
  await page.keyboard.press("Enter");
  await expect(win(page).locator(":focus")).toHaveCount(1); // never dropped to the page
};
/** The default draft needs Codex, which ships signed out. */
const connectCodex = (page: Page) =>
  page.evaluate(() => {
    const a = (window as unknown as Hooks).__agents;
    a.setState({ st: { ...a.getState().st, codex: "ready" }, share: { ...a.getState().share, codex: true } });
  });

test("?scene=rooms lists the sample rooms and filters them", async ({ page }) => {
  await open(page, "rooms");
  await expect(win(page).getByRole("button", { name: /—/ })).toHaveCount(5);
  await expect(win(page)).toContainText("No agent process, worktree or merge is real.");
  await win(page).getByRole("button", { name: "Recently completed 1" }).click();
  await expect(win(page).getByRole("button", { name: /—/ })).toHaveCount(1);
  await expect(page.locator("input[type=password]")).toHaveCount(0);
});

test("?scene=roomsetup shows the tasks, and ?scene=roomempty the empty room", async ({ page }) => {
  await open(page, "roomsetup");
  await expect(win(page).getByRole("textbox", { name: "Task 1 title" })).toHaveValue("Implement API response caching");
  await open(page, "roomempty");
  await expect(win(page).getByRole("heading", { name: "DevPulse / Dependency tidy" })).toBeVisible();
  await expect(win(page)).toContainText("No tasks yet · Not planned yet.");
});

test("keyboard only: from the list to a started room that survives a reload, then stop it", async ({ page }) => {
  await open(page);
  await connectCodex(page);
  await page.getByRole("button", { name: "Agent Hub", exact: true }).focus();
  await page.keyboard.press("Enter");
  const hub = page.getByTestId("win-hub");
  await hub.getByRole("button", { name: "Agent Rooms", exact: true }).focus();
  await page.keyboard.press("Enter");
  await hub.getByRole("button", { name: "Create new room" }).focus();
  await page.keyboard.press("Enter");
  for (const next of ["name the room", "select agents", "assign tasks", "configure isolation", "review and start"]) await press(page, `Next: ${next}`);
  await press(page, "Start Agent Room");
  await expect(win(page).getByRole("heading", { name: "DevPulse / API improvement" })).toBeVisible();
  const status = win(page).locator("header").getByRole("status");
  await expect(status).not.toHaveText("Stopped");
  await page.reload();
  await page.waitForFunction(() => "__rooms" in window);
  await page.getByRole("button", { name: "Agent Hub", exact: true }).click();
  await page.getByTestId("win-hub").getByRole("button", { name: "Agent Rooms", exact: true }).click();
  await page.getByTestId("win-hub").getByRole("button", { name: /API improvement/ }).click();
  await expect(status).toHaveText("Stopped"); // no timer survives a reload
});

test("an agent that is not connected blocks Start and is named", async ({ page }) => {
  await open(page, "roomsetup");
  await press(page, "Next: configure isolation");
  await press(page, "Next: review and start");
  await press(page, "Start Agent Room");
  await expect(win(page).getByRole("alert")).toContainText("Codex is not connected.");
});

for (const theme of ["dark", "light"] as const)
  for (const [scene, steps] of [["rooms", []], ["roomempty", []], ["roomsetup", []], ["roomsetup", [1]], ["roomsetup", [3]], ["roomsetup", [5]], ["roomsetup", [6]]] as const)
    test(`axe: ${scene}${steps.length ? ` step ${steps[0]}` : ""} ${theme}`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await open(page, scene);
      for (const n of steps) await win(page).getByRole("navigation", { name: "Room setup steps" }).getByRole("button").nth(n - 1).click();
      await page.evaluate((t) => (window as unknown as Hooks).__shell.setState({ themeOverride: t }), theme);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await expect(win(page).locator("h1").first()).toBeVisible();
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    });

import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";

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
  await expect(win(page, "agent").getByRole("button", { name: "Open beside editor" })).toHaveCount(0);
  await win(page, "agent").getByRole("button", { name: "+ New session" }).click();
  await expect(win(page, "hub").getByRole("heading", { name: "New session" })).toBeVisible();
});

/** The finished sample session, picked in the Session manager. */
async function sample(page: Page) {
  await boot(page);
  await page.getByRole("navigation", { name: "Spine" }).getByRole("button", { name: /Agent Hub/ }).click();
  const hub = win(page, "hub");
  await hub.getByRole("navigation", { name: "Agent Hub sections" }).getByRole("button", { name: /^Sessions/ }).click();
  await hub.getByRole("button", { name: /^Menu scoring tests/ }).click();
}

test("View summary from the Session manager raises the session overview", async ({ page }) => {
  await sample(page);
  await win(page, "hub").getByRole("button", { name: "View summary" }).click();
  await expect(win(page, "session")).toContainText("3 files changed");
  await expect(win(page, "session").locator("[data-wintab]")).toHaveAttribute("data-active", "true");
  await expect(win(page, "hub")).toBeHidden();
});

test("Start again from the terminal prefills the launch form", async ({ page }) => {
  await sample(page);
  await win(page, "hub").getByRole("button", { name: "Open session" }).click();
  await win(page, "agent").getByRole("button", { name: "Start again" }).click();
  await expect(win(page, "hub").getByRole("heading", { name: "New session" })).toBeVisible();
  await expect(win(page, "hub").getByLabel("Initial task")).toHaveValue("Write tests for menu scoring");
  await expect(win(page, "hub").getByLabel("Session name")).toHaveValue("Menu scoring tests");
});

test("a short added line is tinted across the whole scroll width", async ({ page }) => {
  await sample(page);
  await win(page, "hub").getByRole("button", { name: "View changes" }).click();
  await page.evaluate(() => (window as unknown as { __shell: { getState(): { nudgeSize(a: string, w: number, h: number): void } } }).__shell.getState().nudgeSize("git", -320, 0));
  const diff = win(page, "git").getByRole("group", { name: /^Diff of/ });
  // The Changes window is a lazy chunk: wait until its pane has laid out and overflows.
  await expect.poll(() => diff.evaluate((p) => p.scrollWidth > p.clientWidth)).toBe(true);
  const size = await diff.evaluate((pane) => {
    const added = [...pane.querySelectorAll<HTMLElement>('[data-d="+"]')];
    const short = added.reduce((a, b) => (b.textContent!.length < a.textContent!.length ? b : a));
    return { row: short.offsetWidth, scroll: pane.scrollWidth, client: pane.clientWidth };
  });
  expect(size.scroll).toBeGreaterThan(size.client); // otherwise the check proves nothing
  expect(size.row).toBe(size.scroll);
});

const spine = (page: Page) => page.getByRole("navigation", { name: "Spine" });
const CC = "Claude Code · waiting for approval · Score trend";
const CX = "Codex · running · Scoring review";

test("agent tiles on the Spine name agent, state and session, and open the request", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?scene=agentwork");
  await expect(spine(page).getByRole("button", { name: CX })).toBeVisible();
  await expect(spine(page).locator("[data-agent-state]")).toHaveCount(2);
  await spine(page).getByRole("button", { name: CC }).click();
  await expect(page.getByRole("alertdialog")).toBeVisible();
});

test("with the preference off the Spine has no agent tiles", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?scene=agentwork");
  await expect(spine(page).locator("[data-agent-state]")).toHaveCount(2);
  await page.evaluate(() => {
    const a = (window as unknown as Hooks).__agents.getState;
    a().edit({ spine: false });
    a().savePrefs();
  });
  await expect(spine(page).locator("[data-agent-state]")).toHaveCount(0);
});

test("with many apps and three sessions every Spine button stays inside the stage", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?scene=agentwork");
  await page.waitForFunction(() => "__agents" in window && "__shell" in window);
  await page.evaluate(() => {
    const w = window as unknown as { __agents: { getState(): { newSession(a: string, p: string): void; start(c: string[]): void } }; __shell: { getState(): { open(a: string): void } } };
    w.__agents.getState().newSession("claude", "devpulse");
    w.__agents.getState().start([]);
    for (const app of ["code", "web", "term", "files", "agent", "git", "project", "session"]) w.__shell.getState().open(app);
  });
  await expect(spine(page).locator("[data-agent-state]")).toHaveCount(3);
  expect(await spine(page).locator("button[data-state]").count()).toBeGreaterThanOrEqual(7);
  await expect(spine(page).locator('[data-spine-app="project"]')).toHaveCount(1);
  await expect(spine(page).locator('[data-spine-app="session"]')).toHaveCount(0);
  for (const b of await spine(page).getByRole("button").all()) {
    const box = (await b.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(900);
  }
});

test("a blocked session says so in its label and mark; only the focused tile has the bar", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?scene=agentwork");
  await page.waitForFunction(() => "__agents" in window);
  await page.evaluate(() => {
    const w = window as unknown as { __agents: { getState(): { toggleShare(a: string): void; focusSession(id: string): void } }; __scheduler: { manual(): void; step(ms: number): void } };
    w.__scheduler.manual();
    w.__agents.getState().toggleShare("codex");
    w.__agents.getState().focusSession("s5"); // the step it schedules finds sharing off
    w.__scheduler.step(2400);
  });
  const tile = spine(page).getByRole("button", { name: "Codex · blocked · Scoring review" });
  await expect(tile.locator("[data-state-mark]")).toHaveCSS("height", "4px");
  await expect(tile.locator("[data-focus-mark]")).toHaveCount(1);
  await expect(spine(page).locator("[data-focus-mark]")).toHaveCount(1);
});

// ---- Task 5: scenes and acceptance ----
async function scene(page: Page, id: "agentwork" | "agentapproval", url = `/?scene=${id}`) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(url);
  await page.waitForFunction(() => "__agents" in window);
}
const stored = (page: Page) => page.evaluate(() => JSON.stringify({ ...localStorage }));
const noPassword = (page: Page) => expect(page.locator("input[type=password]")).toHaveCount(0);

test("?scene=agentwork shows step 5 of 9 waiting on npm test and writes nothing", async ({ page }) => {
  await boot(page);
  const before = await stored(page);
  await scene(page, "agentwork");
  for (const app of APPS) await expect(win(page, app)).toBeVisible();
  await expect(win(page, "hub")).toHaveCount(0);
  await expect(win(page, "agent")).toContainText("Step 5 of 9");
  await expect(win(page, "agent")).toContainText("Waiting for your approval");
  await expect(win(page, "agent").getByRole("button", { name: "Review request" })).toBeVisible();
  await expect(win(page, "agent").getByRole("log")).toContainText("asks to run a command: npm test");
  await noPassword(page);
  expect(await stored(page)).toBe(before);
});

test("?scene=agentapproval opens the sheet on Decide later; Esc leaves it waiting", async ({ page }) => {
  await boot(page);
  const before = await stored(page);
  await scene(page, "agentapproval");
  const sheet = page.getByRole("alertdialog", { name: "Claude Code wants to read another folder" });
  await expect(sheet.getByRole("button", { name: "Decide later" })).toBeFocused();
  await expect(page.getByTestId("sheet-veil")).toBeVisible();
  await noPassword(page);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(win(page, "agent")).toContainText("Waiting for your approval");
  expect(await stored(page)).toBe(before);
});

test("keyboard only: open the tile, review, allow once, open a changed file, your editor, stop", async ({ page }) => {
  await scene(page, "agentwork");
  const press = async (b: Locator) => {
    expect(await b.getAttribute("tabindex")).not.toBe("-1"); // focus() would reach it anyway
    await b.focus();
    await expect(b).toBeFocused();
    await page.keyboard.press("Enter");
  };
  const sheet = page.getByRole("alertdialog");
  await press(spine(page).getByRole("button", { name: CC }));
  await expect(sheet.getByRole("button", { name: "Decide later" })).toBeFocused();
  await page.keyboard.press("Enter"); // Enter on the default never approves
  await expect(sheet).toHaveCount(0);
  await press(win(page, "agent").getByRole("button", { name: "Review request" }));
  await press(sheet.getByRole("button", { name: "Allow once" }));
  await expect(win(page, "agent").getByRole("log")).toContainText("allowed once by you");
  // Not the file the scene opens with (trend.ts), so this fails if nothing happens.
  await expect(win(page, "code")).not.toContainText("src/api/pulse.ts");
  await press(win(page, "git").getByRole("group", { name: "Changed files" }).getByRole("button", { name: /pulse\.ts/ }));
  await press(win(page, "git").getByRole("button", { name: "Open in editor" }));
  await expect(win(page, "code")).toContainText("src/api/pulse.ts");
  await press(win(page, "code").getByRole("button", { name: "Your editor" }));
  await expect(win(page, "code").getByRole("button", { name: "Your editor" })).toHaveCount(0);
  await press(win(page, "agent").getByRole("button", { name: "Stop session" }));
  await expect(win(page, "agent")).toContainText("Stopped by you");
  await expect(spine(page).getByRole("button", { name: CC })).toHaveCount(0);
});

for (const id of ["agentwork", "agentapproval"] as const)
  for (const theme of ["dark", "light"] as const)
    test(`axe: ${id} ${theme}, Reduce motion and transparency`, async ({ page }) => {
      await page.addInitScript(() => localStorage.setItem("mosaic.system.v1", JSON.stringify({ v: 1, motion: "off", transparency: "off" })));
      await scene(page, id);
      await page.waitForFunction(() => "__shell" in window);
      await page.evaluate((t) => (window as unknown as { __shell: { setState(s: object): void } }).__shell.setState({ themeOverride: t }), theme);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await expect(page.locator("html")).toHaveAttribute("data-motion", "off");
      await expect(page.locator("html")).toHaveAttribute("data-transparency", "off");
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
      await noPassword(page);
    });

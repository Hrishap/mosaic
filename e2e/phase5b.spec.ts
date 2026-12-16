import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";

// Task 3: the agent terminal and the session approval sheet. All of it is simulated.
type S = { id: string; phase: string };
type Agents = { getState(): { newSession(a: string, p: string): void; setForm(p: object): void; start(c: string[]): void; sessions: S[]; instruct(id: string, t: string): void } };
type Hooks = {
  __agents: Agents;
  __scheduler: { manual(): void; step(ms: number): void };
  __shell: { setState(s: object): void };
  __session: { setState(s: { phase: string }): void };
  __notify: { getState(): { list: { id: string; type: string; title: string; resolved?: string; dest: { session?: string } }[]; go(id: string): void } };
};

const term = (page: Page) => page.getByTestId("win-agent");
const log = (page: Page) => term(page).getByRole("log");
const sheetOf = (page: Page) => page.getByRole("alertdialog");

/** A real session, run up to its first request (the second folder). */
async function seed(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.waitForFunction(() => "__agents" in window);
  await page.evaluate(() => {
    const w = window as unknown as Hooks;
    w.__scheduler.manual();
    const a = w.__agents.getState;
    a().newSession("claude", "devpulse");
    a().setForm({ share: true });
    a().start([]);
    for (let i = 0; i < 3; i++) w.__scheduler.step(2400);
  });
  await expect(term(page).getByText("Paused for your approval")).toBeVisible();
}
const review = async (page: Page) => {
  await term(page).getByRole("button", { name: "Review request" }).click();
  await expect(sheetOf(page).getByRole("button", { name: "Decide later" })).toBeFocused();
};
const ask = (page: Page) => page.evaluate(() => (window as unknown as Hooks).__notify.getState().list.find((n) => n.type === "approval" && n.dest.session)!.resolved ?? null);

test("a started session opens the terminal; Allow once runs the step", async ({ page }) => {
  await seed(page);
  await expect(term(page)).toContainText("Sample session drawn by MOSAIC. Not the provider’s interface.");
  await expect(term(page).getByRole("button", { name: /Claude Code.*Waiting for approval/ })).toBeVisible();
  await expect(page.getByTestId("win-hub")).toBeHidden();
  await review(page);
  const sheet = sheetOf(page);
  await expect(sheet).toContainText("Current access");
  await expect(sheet).toContainText("Only the project folder is open");
  await expect(sheet).toContainText("Potential impact");
  await expect(sheet.getByRole("button", { name: "Allow in this session" })).toBeVisible();
  await sheet.getByRole("button", { name: "Allow once" }).click();
  await expect(sheet).toHaveCount(0);
  await expect(log(page)).toContainText("allowed once by you");
  expect(await ask(page)).toBe("Allowed once");
});

test("Deny is shown in the log", async ({ page }) => {
  await seed(page);
  await review(page);
  await sheetOf(page).getByRole("button", { name: "Deny", exact: true }).click();
  await expect(log(page)).toContainText("denied by you");
});

test("Escape decides later: still waiting, notification unanswered", async ({ page }) => {
  await seed(page);
  await review(page);
  await page.keyboard.press("Escape");
  await expect(sheetOf(page)).toHaveCount(0);
  await expect(term(page).getByText("Paused for your approval")).toBeVisible();
  expect(await ask(page)).toBeNull();
});

test("a locked screen shows no sheet", async ({ page }) => {
  await seed(page);
  await review(page);
  await page.keyboard.press("Control+Alt+l");
  await expect(sheetOf(page)).toHaveCount(0);
  await page.evaluate(() => (window as unknown as Hooks).__session.setState({ phase: "desktop" }));
  await expect(sheetOf(page)).toBeVisible();
});

test("Stop closes the open sheet and ends the session; its notification opens the terminal and no sheet", async ({ page }) => {
  await seed(page);
  await review(page);
  const note = await page.evaluate(() => (window as unknown as Hooks).__notify.getState().list.find((n) => n.type === "approval" && n.dest.session)!.id);
  await term(page).getByRole("button", { name: "Stop session" }).click();
  await expect(sheetOf(page)).toHaveCount(0);
  await expect(log(page)).toContainText("Stopped by you. Changes made so far are kept.");
  await expect(term(page).getByRole("textbox", { name: "Instruction for the agent" })).toBeDisabled();
  await page.evaluate((id) => {
    const w = window as unknown as Hooks;
    w.__shell.setState({ sets: { dev: [], study: [], reel: [] } });
    w.__notify.getState().go(id);
  }, note);
  await expect(term(page)).toBeVisible();
  await expect(sheetOf(page)).toHaveCount(0);
});

test("an unanswered approval notification opens the terminal and the sheet", async ({ page }) => {
  await seed(page);
  await page.evaluate(() => {
    const w = window as unknown as Hooks;
    w.__shell.setState({ sets: { dev: [], study: [], reel: [] } });
    const n = w.__notify.getState();
    n.go(n.list.find((x) => x.type === "approval" && x.dest.session)!.id);
  });
  await expect(term(page)).toBeVisible();
  await expect(sheetOf(page)).toBeVisible();
});

test("a secret typed as an instruction is refused and never stored", async ({ page }) => {
  await seed(page);
  const input = term(page).getByRole("textbox", { name: "Instruction for the agent" });
  await input.fill("use token=abc123");
  await input.press("Enter");
  await expect(page.locator("[data-toast]")).toContainText("Instruction not added");
  await expect(input).toHaveValue("");
  await expect(log(page)).not.toContainText("abc123");
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain("abc123");
  await input.fill("keep it small");
  await input.press("Enter");
  await expect(log(page)).toContainText("keep it small");
});

test("with no session focused the terminal lists the sessions", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.waitForFunction(() => "__shell" in window);
  await page.evaluate(() => (window as unknown as { __shell: { getState(): { open(a: string): void } } }).__shell.getState().open("agent"));
  await expect(term(page)).toContainText("No session selected");
  await expect(term(page)).toContainText("Sample session drawn by MOSAIC. Not the provider’s interface.");
  await term(page).getByRole("button", { name: /Review API v2/ }).click();
  await expect(term(page)).toContainText("Codex needs you to sign in with OpenAI");
  await expect(term(page).getByRole("button", { name: "Open Agent Hub" })).toBeVisible();
});

for (const theme of ["dark", "light"] as const)
  test(`axe: terminal and session sheet ${theme}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await seed(page);
    await page.evaluate((t) => (window as unknown as Hooks).__shell.setState({ themeOverride: t }), theme);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await review(page);
    // Whole page: past 9 unread, so the Spine clock label is checked too.
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  });

// Task 4: the New session form.
const hub = (page: Page) => page.getByTestId("win-hub");
const able = (page: Page) => hub(page).getByRole("complementary", { name: "This session will be able to" });
const start = (page: Page) => hub(page).getByRole("button", { name: "Start Session" });
const group = (page: Page, name: string) => hub(page).getByRole("group", { name, exact: true });

async function launch(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?scene=agentlaunch");
  await page.waitForFunction(() => "__agents" in window);
  await expect(hub(page).getByRole("heading", { name: "New session" })).toBeVisible();
}

test("the launch form starts a session in the agent terminal", async ({ page }) => {
  await launch(page);
  await expect(hub(page).getByRole("button", { name: "New session" })).toHaveAttribute("aria-current", "page");
  await expect(hub(page)).toContainText("Simulated: no process or command starts.");
  expect((await new AxeBuilder({ page }).include("[data-testid=win-hub]").analyze()).violations).toEqual([]);
  await hub(page).getByLabel("Initial task").fill("Tidy the pulse types");
  await start(page).click();
  await expect(log(page)).toContainText("Tidy the pulse types");
});

test("an agent that is not signed in offers Connect; profiles and limits change the summary", async ({ page }) => {
  await launch(page);
  await hub(page).getByRole("button", { name: /^Codex/ }).click();
  await expect(hub(page)).toContainText("Codex needs authentication before it can start.");
  await expect(hub(page).getByRole("button", { name: "Connect", exact: true })).toBeVisible();
  await hub(page).getByRole("button", { name: /^Claude Code/ }).click();
  await group(page, "Permission profile").getByRole("button", { name: /^Custom/ }).click();
  await hub(page).getByRole("button", { name: "Terminal commands Off" }).click();
  await hub(page).getByRole("button", { name: "Edit files Deny" }).click();
  await expect(able(page)).toContainText(/Edit files\s*Deny/);
  await expect(able(page)).toContainText(/Terminal commands\s*Off/);
  await expect(able(page)).not.toContainText("Narrowed by");
  await page.evaluate(() => (window as unknown as { __agents: { setState(s: object): void } }).__agents.setState({ limits: { claude: { net: "off" } } }));
  await expect(able(page)).toContainText("Narrowed by Claude Code’s access settings: Internet access.");
});

test("a folder outside the project and a fourth open session are refused", async ({ page }) => {
  await launch(page);
  await hub(page).getByLabel("Working directory").fill("~/Documents");
  await start(page).click();
  await expect(hub(page).getByRole("alert")).toHaveText("That folder is not available inside DevPulse. Use ~/Projects/devpulse or a folder in it.");
  await page.evaluate(() => {
    const a = (window as unknown as Hooks).__agents.getState;
    for (let i = 0; i < 3; i++) { a().newSession("claude", "devpulse"); a().start([]); }
    a().newSession("claude", "devpulse");
  });
  await page.getByRole("navigation", { name: "Spine" }).getByRole("button", { name: /Agent Hub/ }).click();
  await start(page).click();
  await expect(hub(page).getByRole("alert")).toHaveText("Three sessions are already open. Stop one first.");
});

test("Memory context is opt-in and never lists an excluded item", async ({ page }) => {
  await launch(page);
  const note = hub(page).getByRole("button", { name: "Include pulse-api-notes.md" });
  await expect(note).toHaveAttribute("aria-pressed", "false");
  await expect(hub(page).getByRole("button", { name: "Include pulse.ts" })).toBeVisible();
  await note.click();
  await page.evaluate(() => (window as unknown as { __memory: { getState(): { exclude(k: string, v: string): void } } }).__memory.getState().exclude("File type", "*.md"));
  await expect(note).toHaveCount(0);
  await start(page).click();
  await expect(log(page)).toContainText("Add a score trend to getPulse");
  await expect(log(page)).not.toContainText("context you approved");
});

test("keyboard only: reach and press Start Session", async ({ page }) => {
  await launch(page);
  await hub(page).getByLabel("Initial task").focus();
  for (let i = 0; i < 40 && !(await start(page).evaluate((b) => b === document.activeElement)); i++) await page.keyboard.press("Tab");
  await expect(start(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(log(page)).toContainText("Add a score trend to getPulse");
});

// Task 5: the session manager and the Overview.
const rows = (page: Page) => hub(page).locator("[data-session]");
const detail = (page: Page) => hub(page).getByRole("complementary", { name: "Session details" });
const tab = (page: Page, name: string) => hub(page).getByRole("tab", { name: new RegExp(`^${name} \\d`) });
const rail = (page: Page, name: string) => hub(page).getByRole("navigation", { name: "Agent Hub sections" }).getByRole("button", { name: new RegExp(`^${name}`) });

async function manager(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?scene=agentsessions");
  await page.waitForFunction(() => "__agents" in window);
  await expect(hub(page).getByRole("heading", { name: "Sessions" })).toBeVisible();
  await page.evaluate(() => (window as unknown as Hooks).__scheduler.manual());
}

test("the session manager lists five sessions with counts and the chosen one", async ({ page }) => {
  await manager(page);
  await expect(rows(page)).toHaveCount(5);
  for (const [name, n] of [["All", 5], ["Running", 1], ["Waiting for approval", 1], ["Completed", 1], ["Stopped", 1], ["Blocked", 1]] as const)
    await expect(tab(page, name)).toHaveText(`${name} ${n}`);
  await expect(rail(page, "Sessions")).toHaveText("Sessions!1 waiting for approval");
  await expect(detail(page).getByRole("heading", { name: "Score trend" })).toBeVisible();
  await expect(detail(page)).toContainText("Waiting for approval · read ~/Projects/shared-types");
  await expect(detail(page)).toContainText("Claude Code by Anthropic");
  await expect(detail(page)).toContainText("Asked for folder access");
  await hub(page).getByRole("button", { name: /^Review API v2/ }).click();
  await expect(detail(page).getByRole("heading", { name: "Review API v2" })).toBeVisible();
});

test("filter, stop, remove from recent and remove finished", async ({ page }) => {
  await manager(page);
  await tab(page, "All").focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(tab(page, "Waiting for approval")).toHaveAttribute("aria-selected", "true");
  await expect(rows(page)).toHaveCount(1);
  await detail(page).getByRole("button", { name: "Stop session" }).click();
  await expect(rows(page)).toHaveCount(0);
  await expect(hub(page)).toContainText("No pending approvals");
  await expect(hub(page)).toContainText("When an agent needs permission, it pauses and shows up here.");
  await tab(page, "Stopped").click();
  await expect(rows(page)).toHaveCount(2);
  await detail(page).getByRole("button", { name: "Remove from recent" }).click();
  await expect(rows(page)).toHaveCount(1);
  await tab(page, "All").click();
  await hub(page).getByRole("button", { name: "Remove finished" }).click();
  await expect(rows(page)).toHaveCount(2); // the running one and the blocked one
  await expect(tab(page, "Completed")).toHaveText("Completed 0");
});

test("View changes opens Changes and Open goes to the terminal", async ({ page }) => {
  await manager(page);
  await detail(page).getByRole("button", { name: "View changes" }).click();
  await expect(page.getByTestId("win-git")).toBeVisible();
  await page.getByRole("navigation", { name: "Spine" }).getByRole("button", { name: /Agent Hub/ }).click();
  await hub(page).getByRole("button", { name: "Open Menu scoring tests" }).click();
  await expect(log(page)).toContainText("14 passed");
});

test("the Overview shows the waiting request and Review opens the sheet", async ({ page }) => {
  await manager(page);
  await rail(page, "Overview").click();
  await expect(hub(page)).toContainText("Claude Code is waiting for your approval");
  await expect(hub(page)).toContainText("2runningsessions");
  await expect(hub(page).locator('[data-agent="Claude Code"]')).toContainText("1 active session");
  await hub(page).getByRole("button", { name: "All sessions" }).click();
  await expect(rows(page)).toHaveCount(5);
  await rail(page, "Overview").click();
  await hub(page).getByRole("button", { name: "Review request" }).click();
  await expect(sheetOf(page)).toBeVisible();
});

for (const theme of ["dark", "light"] as const)
  test(`axe: session manager and Overview ${theme}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await manager(page);
    await page.evaluate((t) => (window as unknown as Hooks).__shell.setState({ themeOverride: t }), theme);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    const scan = async () => (await new AxeBuilder({ page }).analyze()).violations;
    expect(await scan()).toEqual([]);
    await rail(page, "Overview").click();
    expect(await scan()).toEqual([]);
  });

test("a second Enter after Remove does not remove the next session", async ({ page }) => {
  await manager(page);
  // Stop the first row, so the one selected after a removal is removable too.
  await detail(page).getByRole("button", { name: "Stop session" }).click();
  await hub(page).getByRole("button", { name: /^Menu scoring tests/ }).click();
  const remove = detail(page).getByRole("button", { name: "Remove from recent" });
  await remove.focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await expect(rows(page)).toHaveCount(4);
  await expect(remove).toHaveAccessibleDescription("Removing a session cannot be undone.");
  await expect(hub(page).getByRole("button", { name: "Remove finished" })).toHaveAccessibleDescription("Removing a session cannot be undone.");
});
// ---- Task 6: acceptance ----
const noPassword = (page: Page) => expect(page.locator("input[type=password]")).toHaveCount(0);

for (const theme of ["dark", "light"] as const)
  test(`axe: agentlaunch ${theme}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await launch(page);
    await page.evaluate((t) => (window as unknown as Hooks).__shell.setState({ themeOverride: t }), theme);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  });

for (const off of [null, "motion", "transparency"] as const)
  test(`session views with ${off ? `Reduce ${off}` : "effects on"}`, async ({ page }) => {
    if (off) await page.addInitScript((k) => localStorage.setItem("mosaic.system.v1", JSON.stringify({ v: 1, [k]: "off" })), off);
    const check = async () => {
      const got = await page.evaluate(() => {
        const roots = "[data-testid=win-hub], [data-testid=win-agent], [role=alertdialog]";
        const all = [...document.querySelectorAll(roots)].flatMap((r) => [r, ...r.querySelectorAll("*")]).map((e) => getComputedStyle(e));
        return {
          moving: all.filter((s) => s.animationName !== "none" || s.transitionDuration.split(",").some((d) => parseFloat(d) > 0)).length,
          blurred: all.filter((s) => s.backdropFilter !== "none" || /blur\([1-9]/.test(s.filter)).length,
          ambient: all.filter((s) => s.boxShadow.includes("48px")).length,
        };
      });
      if (off === "motion") expect(got.moving).toBe(0);
      else expect(got.moving).toBeGreaterThan(0);
      expect(got.blurred).toBe(0);
      if (off) expect(got.ambient).toBe(0);
    };
    await seed(page);
    await review(page);
    await check(); // terminal and sheet
    await sheetOf(page).getByRole("button", { name: "Decide later" }).click();
    await page.getByRole("navigation", { name: "Spine" }).getByRole("button", { name: /Agent Hub/ }).click();
    await rail(page, "Sessions").click();
    await check();
    await hub(page).getByRole("button", { name: "New session", exact: true }).click();
    await check();
  });

test("keyboard only: Spine to an answered request, with no password field on the way", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.waitForFunction(() => "__agents" in window);
  await page.evaluate(() => (window as unknown as Hooks).__scheduler.manual());
  const press = async (target: Locator) => {
    for (let i = 0; i < 100; i++) {
      if (await target.evaluate((el) => el === document.activeElement)) return page.keyboard.press("Enter");
      await page.keyboard.press("Tab");
    }
    throw new Error("not reachable with Tab");
  };
  await press(page.getByRole("navigation", { name: "Spine" }).getByRole("button", { name: "Agent Hub", exact: true }));
  await press(rail(page, "Sessions"));
  await noPassword(page); // manager
  await press(hub(page).getByRole("button", { name: "New session", exact: true }));
  await noPassword(page); // launch form
  await press(start(page));
  await expect(log(page)).toContainText("Add a score trend to getPulse");
  await page.evaluate(() => { for (let i = 0; i < 3; i++) (window as unknown as Hooks).__scheduler.step(2400); });
  await expect(term(page).getByText("Paused for your approval")).toBeVisible();
  await noPassword(page); // terminal
  await press(term(page).getByRole("button", { name: "Review request" }));
  await expect(sheetOf(page).getByRole("button", { name: "Decide later" })).toBeFocused();
  await noPassword(page); // session sheet
  await press(sheetOf(page).getByRole("button", { name: "Allow once" }));
  await expect(sheetOf(page)).toHaveCount(0);
  await expect(log(page)).toContainText("allowed once by you");
});

test("Clear finished is disabled once every session left is live", async ({ page }) => {
  await seed(page);
  await page.evaluate(() => (window as unknown as { __agents: { getState(): { openHub(p: string): void } } }).__agents.getState().openHub("prefs"));
  const clear = page.getByRole("button", { name: "Clear finished" });
  await clear.click();
  await expect(clear).toBeDisabled();
});

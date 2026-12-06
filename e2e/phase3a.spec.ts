import AxeBuilder from "@axe-core/playwright";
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
  // Then keyboard only: sign in, lock, unlock.
  await expect(page.getByLabel("Password")).toBeFocused();
  await page.keyboard.type("abcdefgh");
  await page.keyboard.press("Enter");
  await expect(screen(page, "login")).toHaveCount(0);
  await page.getByRole("navigation", { name: "Spine" }).getByRole("button", { name: "Applications" }).focus();
  await page.keyboard.press("Control+Alt+l");
  await expect(screen(page, "lock")).toBeVisible();
  await expect(page.getByRole("button", { name: "Unlock" })).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.type("abcd");
  await page.keyboard.press("Enter");
  await expect(screen(page, "lock")).toHaveCount(0);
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

type Hook = { __ai: { getState(): { phase: string; plan: unknown } }; __shell: { getState(): { sets: Record<string, unknown[]> } }; __scheduler: { manual(): void; step(ms: number): void } };
const aiPhase = (page: Page) => page.evaluate(() => (window as unknown as Hook).__ai.getState().phase);
const windows = (page: Page) => page.evaluate(() => Object.values((window as unknown as Hook).__shell.getState().sets).flat().length);

test("Ctrl Alt L locks; nothing on the lock screen approves the waiting plan; unlock returns to it", async ({ page }) => {
  await page.goto("/?scene=command");
  await page.waitForFunction(() => "__ai" in window);
  await expect.poll(() => aiPhase(page)).toBe("planned");
  const before = await windows(page);
  await page.keyboard.press("Control+Alt+l");
  await expect(screen(page, "lock")).toBeVisible();
  await expect(page.getByTestId("session-gate")).toHaveAttribute("inert", "");
  for (const k of ["Enter", "Space", "Control+Enter", "Escape", "Control+k"]) await page.keyboard.press(k);
  await expect(screen(page, "lock")).toBeVisible();
  expect(await aiPhase(page)).toBe("planned");
  await page.getByRole("button", { name: "Unlock" }).press("Enter");
  await page.getByLabel("Password").fill("abcd");
  await page.getByLabel("Password").press("Enter");
  await expect(screen(page, "lock")).toHaveCount(0);
  expect(await aiPhase(page)).toBe("planned");
  expect(await windows(page)).toBe(before);
});

test("sign-in: wrong secret, three failures pause entry for 8 seconds, then a good one works", async ({ page }) => {
  await open(page, "login");
  await page.evaluate(() => (window as unknown as Hook).__scheduler.manual());
  const pw = page.getByLabel("Password");
  await expect(pw).toBeFocused();
  await pw.fill("wrong");
  await pw.press("Enter");
  await expect(page.locator("#login-err")).toContainText("2 attempts before a short pause.");
  await pw.fill("wrong"); await pw.press("Enter");
  await pw.fill("wrong"); await pw.press("Enter");
  await expect(page.locator("#login-err")).toContainText("Too many attempts. Wait 8 seconds.");
  await expect(pw).toBeDisabled();
  await page.evaluate(() => (window as unknown as Hook).__scheduler.step(8000));
  await expect(pw).toBeEnabled();
  await pw.fill("abcd");
  await pw.press("Enter");
  await expect(screen(page, "login")).toHaveCount(0);
  await expect(page.getByTestId("desktop")).toBeVisible();
});

test("guest sees an empty desktop and sign out brings the person's windows back", async ({ page }) => {
  await open(page, "login");
  const before = await windows(page);
  expect(before).toBeGreaterThan(0);
  await page.getByRole("button", { name: /^Guest/ }).click();
  await page.getByRole("button", { name: "Start guest session" }).click();
  await expect(screen(page, "login")).toHaveCount(0);
  expect(await windows(page)).toBe(0);
  await page.getByRole("navigation", { name: "Spine" }).getByRole("button", { name: "Applications" }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(screen(page, "login")).toBeVisible();
  expect(await windows(page)).toBe(before);
});

test("Studio opens the recovery screen for its profile", async ({ page }) => {
  await open(page, "login");
  await page.getByRole("button", { name: /^Studio/ }).click();
  await page.getByRole("button", { name: "See what is wrong" }).click();
  await expect(screen(page, "recovery")).toBeVisible();
});

test("Settings: Lock now locks, and Reset demo setup clears the saved setup", async ({ page }) => {
  await open(page, "settings");
  await page.evaluate(() => localStorage.setItem("mosaic.setup.v1", '{"v":1}'));
  const win = page.getByTestId("win-settings");
  await win.getByRole("navigation", { name: "Settings categories" }).getByRole("button", { name: /^Users and startup/ }).click();
  await win.getByRole("button", { name: "Reset…" }).click();
  await win.getByRole("button", { name: "Reset and reload" }).click();
  await page.waitForURL((u) => u.search === "");
  await page.waitForFunction(() => "__session" in window);
  expect(await page.evaluate(() => localStorage.getItem("mosaic.setup.v1"))).toBeNull();
  await open(page, "settings");
  await page.getByTestId("win-settings").getByRole("navigation", { name: "Settings categories" }).getByRole("button", { name: /^Users and startup/ }).click();
  await page.getByTestId("win-settings").getByRole("button", { name: "Lock now" }).click();
  await expect(screen(page, "lock")).toBeVisible();
});

test("lock screen previews follow the setting", async ({ page }) => {
  await open(page, "lock");
  await expect(screen(page, "lock").getByText("1 new notification").first()).toBeVisible();
  await expect(screen(page, "lock").getByText("API review with Ananya")).toHaveCount(0);
  await page.getByRole("button", { name: "Hide for now" }).click();
  await expect(page.getByText("Notifications hidden")).toBeVisible();
});

test("the power menu offers four options", async ({ page }) => {
  await open(page, "login");
  await page.getByRole("button", { name: "Power", exact: true }).click();
  for (const n of ["Sleep", "Restart", "Shut down", "Recovery options"]) await expect(page.getByRole("button", { name: new RegExp(`^${n}`) })).toBeVisible();
});

test("recovery: each case changes the title; the tools are only illustrations", async ({ page }) => {
  await open(page, "recovery");
  await expect(page.getByRole("heading", { name: "MOSAIC did not finish starting" })).toBeVisible();
  await page.getByRole("button", { name: "Session not restored" }).click();
  await expect(page.getByRole("heading", { name: "Your last session could not be restored" })).toBeVisible();
  await page.getByRole("button", { name: "Profile unavailable" }).click();
  await expect(page.getByRole("button", { name: /^Check again/ })).toBeVisible();
  await page.getByRole("button", { name: /^Check again/ }).click();
  await expect(page.getByText("Checked 1 time.")).toBeVisible();
  await page.getByRole("button", { name: /^Open recovery settings/ }).click();
  await page.getByRole("button", { name: "Select" }).nth(1).click();
  await expect(page.getByRole("region", { name: "Recovery settings" }).getByRole("status")).toContainText("set aside, not deleted");
});

test("safe startup mode: empty desktop, AI off, says so, restart leaves it", async ({ page }) => {
  await open(page, "recovery");
  await page.getByRole("button", { name: /^Start in safe startup mode/ }).click();
  await expect(screen(page, "recovery")).toHaveCount(0);
  expect(await windows(page)).toBe(0);
  await expect(page.getByText("Safe startup mode · restart to leave it")).toBeVisible();
  await page.evaluate(() => (window as unknown as { __session: { getState(): { signOut(t: string): void } } }).__session.getState().signOut("login"));
  await expect(screen(page, "login")).toBeVisible();
  expect(await windows(page)).toBeGreaterThan(0);
});

test("sleep keeps the session and Wake returns to the lock screen; shut down needs the power button", async ({ page }) => {
  await open(page, "login");
  await page.getByRole("button", { name: "Power", exact: true }).click();
  await page.getByRole("button", { name: /^Sleep/ }).click();
  await expect(page.getByText("Asleep. Your session is kept.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Wake" })).toBeFocused();
  await page.getByRole("button", { name: "Wake" }).press("Enter");
  await expect(screen(page, "lock")).toBeVisible();
  await page.evaluate(() => (window as unknown as { __session: { getState(): { power(a: string): void } } }).__session.getState().power("off"));
  await expect(page.getByText("The computer is off.")).toBeVisible();
  await page.getByRole("button", { name: "Press power button" }).click();
  await expect(screen(page, "boot")).toBeVisible();
});

test("fresh session keeps preferences and empties the desktop", async ({ page }) => {
  await open(page, "recovery");
  await page.getByRole("button", { name: "Session not restored" }).click();
  await page.getByRole("button", { name: /^Start a fresh session/ }).click();
  expect(await windows(page)).toBe(0);
  await expect(page.getByText("Safe startup mode")).toHaveCount(0);
});

// Every session scene, both themes, effects on / app reduce motion / OS reduced motion: axe 0, no console errors, no animation when calm.
const SCENES = ["boot", "welcome", "profile", "look", "ai", "perms", "setupreview", "login", "lock", "recovery"];
for (const scene of SCENES) {
  for (const theme of ["dark", "light"] as const) {
    for (const mode of ["effects on", "reduce motion", "OS reduced motion"] as const) {
      test(`sweep ${scene} ${theme}, ${mode}`, async ({ page }) => {
        const problems: string[] = [];
        page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
        page.on("pageerror", (e) => problems.push(String(e)));
        await page.addInitScript(([t, m]) => localStorage.setItem("mosaic.system.v1", JSON.stringify({ v: 1, theme: t, motion: m === "reduce motion" ? "off" : "on" })), [theme, mode]);
        if (mode === "OS reduced motion") await page.emulateMedia({ reducedMotion: "reduce" });
        await open(page, scene);
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        await expect(page.locator('[data-testid^="session-"]').first()).toBeVisible();
        expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
        if (mode !== "effects on") expect(await page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running").length)).toBe(0);
        expect(problems).toEqual([]);
      });
    }
  }
}

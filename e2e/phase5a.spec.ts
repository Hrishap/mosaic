import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";

const open = async (page: Page, scene = "") => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(scene ? `/?scene=${scene}` : "/");
  await page.waitForFunction(() => "__agents" in window);
};
const hubOf = (page: Page) => page.getByTestId("win-hub");

test("the Spine opens Agent Hub with agents grouped by state", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Agent Hub", exact: true }).click();
  const hub = hubOf(page);
  for (const h of ["Connected", "Installed, needs sign-in", "Available"]) await expect(hub.getByRole("heading", { name: h })).toBeVisible();
  await expect(hub).toContainText("simulated");
  await hub.getByRole("button", { name: "Set as default Gemini CLI" }).click();
  await expect(hub.getByTestId("default-agent")).toHaveText("Gemini CLI");
});

test("the session manager says it is not built yet", async ({ page }) => {
  await open(page, "hub");
  await hubOf(page).getByRole("button", { name: "All sessions" }).click();
  await expect(page.locator("[data-toast]")).toContainText("Not built yet (Phase 5b)");
});

test("add agent lists four providers and opens one", async ({ page }) => {
  await open(page, "hub");
  const hub = hubOf(page);
  await hub.getByRole("navigation", { name: "Agent Hub sections" }).getByRole("button", { name: "Add agent" }).click();
  await expect(hub.getByRole("button", { name: /^(Claude Code|Codex|Gemini CLI|Custom Agent) by / })).toHaveCount(4);
  await hub.getByRole("button", { name: /^Codex by / }).click();
  await expect(hub.getByRole("heading", { name: "Codex", exact: true })).toBeVisible();
});

test("connecting Codex asks for workspace access, and declining shares nothing", async ({ page }) => {
  await open(page, "agentconnect");
  const hub = hubOf(page);
  await hub.getByRole("button", { name: "Connect with OpenAI" }).click();
  await expect(hub.getByRole("status")).toContainText("MOSAIC cannot see your password, key or token");
  await hub.getByRole("button", { name: "Simulate: approved" }).click();
  const sheet = page.getByRole("alertdialog", { name: "Let Codex work in DevPulse?" });
  await expect(sheet.getByRole("button", { name: "Decide later" })).toBeFocused();
  await expect(sheet).toContainText("simulated");
  await expect(sheet).toContainText("Edits files inside the project.");
  await expect(sheet).not.toContainText("worktree");
  await sheet.getByRole("button", { name: "Don’t allow" }).click();
  await expect(sheet).toHaveCount(0);
  await expect(hub.getByRole("button", { name: /^Send content to OpenAI: Off/ })).toBeVisible();
});

test("a failed connection can be retried or put back", async ({ page }) => {
  await open(page, "agentconnect");
  const hub = hubOf(page);
  await hub.getByRole("button", { name: "Connect with OpenAI" }).click();
  await hub.getByRole("button", { name: "Simulate: connection fails" }).click();
  await expect(hub.getByRole("alert")).toContainText("Connection failed (simulated)");
  await expect(hub.getByRole("button", { name: "Try again" })).toBeVisible();
  await hub.getByRole("button", { name: "Back to not authenticated" }).click();
  await expect(hub.getByRole("button", { name: "Connect with OpenAI" })).toBeVisible();
});

test("no page of the hub has a password field", async ({ page }) => {
  await open(page, "hub");
  for (const view of ["home", "add", "detail", "prefs", "rooms"]) {
    await page.evaluate((v) => (window as unknown as { __agents: { getState(): { show(p: string, d: string): void } } }).__agents.getState().show(v, "custom"), view);
    await expect(hubOf(page).locator("h1")).toBeVisible();
    await expect(page.locator("input[type=password]")).toHaveCount(0);
  }
});

test("the sample access notification opens the sheet and Escape answers nothing", async ({ page }) => {
  await open(page, "notify");
  await page.locator('[data-note="ag-folder"]').getByRole("button", { name: "Review request" }).click();
  const sheet = page.getByRole("alertdialog", { name: "Let Claude Code work in DevPulse?" });
  await expect(sheet.getByRole("button", { name: "Decide later" })).toBeFocused();
  await expect(hubOf(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  const resolved = await page.evaluate(() => (window as unknown as { __notify: { getState(): { list: { id: string; resolved?: string }[] } } }).__notify.getState().list.find((n) => n.id === "ag-folder")!.resolved ?? null);
  expect(resolved).toBeNull();
});

test("a sheet is not answerable while the screen is locked, and waits", async ({ page }) => {
  await open(page, "notify");
  await page.locator('[data-note="ag-folder"]').getByRole("button", { name: "Review request" }).click();
  const sheet = page.getByRole("alertdialog", { name: "Let Claude Code work in DevPulse?" });
  await expect(sheet).toBeVisible();
  await page.keyboard.press("Control+Alt+l");
  await expect(sheet).toHaveCount(0);
  await page.evaluate(() => (window as unknown as { __session: { setState(s: { phase: string }): void } }).__session.setState({ phase: "desktop" }));
  await expect(sheet.getByRole("button", { name: "Decide later" })).toBeFocused();
});

test("an open layer hides the sheet, which returns when it closes", async ({ page }) => {
  await open(page, "hub");
  await page.evaluate(() => (window as unknown as { __agents: { getState(): { ask(q: object): void } } }).__agents.getState().ask({ kind: "grant", agent: "claude" }));
  const sheet = page.getByRole("alertdialog");
  await expect(sheet).toBeVisible();
  await page.keyboard.press("Control+k");
  await expect(sheet).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(sheet.getByRole("button", { name: "Decide later" })).toBeFocused();
});

for (const how of ["minimize", "close"] as const)
  test(`focus goes to the Spine when the sheet closes after a hub ${how}`, async ({ page }) => {
    await open(page, "hub");
    await page.evaluate((h) => {
      const w = window as unknown as { __agents: { getState(): { ask(q: object): void } }; __shell: { getState(): Record<string, (app: string) => void> } };
      w.__agents.getState().ask({ kind: "grant", agent: "claude" });
      w.__shell.getState()[h]("hub");
    }, how);
    await page.getByRole("alertdialog").getByRole("button", { name: "Decide later" }).click();
    await expect(page.getByRole("button", { name: "Agent Hub", exact: true })).toBeFocused();
  });

test("a secret in a custom command is refused", async ({ page }) => {
  const hub = hubOf(page);
  await open(page);
  await page.getByRole("button", { name: "Agent Hub", exact: true }).click();
  await hub.getByRole("navigation", { name: "Agent Hub sections" }).getByRole("button", { name: "Add agent" }).click();
  await hub.getByRole("button", { name: /^Custom Agent by / }).click();
  await hub.getByLabel("Agent name").fill("x");
  await hub.getByLabel("Start command").fill("x token=1");
  await hub.getByRole("button", { name: "Add this program" }).click();
  await expect(hub.getByRole("alert")).toContainText("Leave keys and passwords out");
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain("token=1");
});

const navTo = (page: Page, name: string) => hubOf(page).getByRole("navigation", { name: "Agent Hub sections" }).getByRole("button", { name }).click();
const recent = (page: Page) => hubOf(page).getByRole("region", { name: "Recent sessions" }).getByRole("button").filter({ hasNotText: "All sessions" });
const stored = (page: Page) => page.evaluate(() => localStorage.getItem("mosaic.agents.v1"));
const openPrefs = async (page: Page) => {
  await open(page);
  await page.getByRole("button", { name: "Agent Hub", exact: true }).click();
  await navTo(page, "Preferences");
  return hubOf(page);
};

test("preferences save only when asked", async ({ page }) => {
  const hub = await openPrefs(page);
  const before = await stored(page);
  await hub.getByRole("combobox", { name: "Default agent" }).selectOption("gemini");
  await expect(hub.getByRole("status")).toHaveText("Unsaved changes");
  expect(await stored(page)).toBe(before);
  await hub.getByRole("button", { name: "Save preferences" }).click();
  await expect(hub.getByRole("status")).toHaveText("Preferences saved");
  expect(JSON.parse((await stored(page))!).def).toBe("gemini");
  await navTo(page, "Overview");
  await expect(hub.getByTestId("default-agent")).toHaveText("Gemini CLI");
});

test("leaving preferences drops unsaved changes", async ({ page }) => {
  const hub = await openPrefs(page);
  await hub.getByRole("combobox", { name: "Default agent" }).selectOption("gemini");
  await hub.getByRole("button", { name: "Keep 25 sessions" }).click();
  await navTo(page, "Overview");
  await navTo(page, "Preferences");
  await expect(hub.getByRole("combobox", { name: "Default agent" })).toHaveValue("claude");
  await expect(hub.getByRole("button", { name: "Keep 10 sessions" })).toHaveAttribute("aria-pressed", "true");
  await expect(hub.getByRole("status")).toHaveText("");
});

test("clear finished and reset work on the sample sessions", async ({ page }) => {
  const hub = await openPrefs(page);
  await hub.getByRole("button", { name: "Clear finished" }).click();
  await navTo(page, "Overview");
  await expect(recent(page)).toHaveCount(1);
  await navTo(page, "Preferences");
  await hub.getByRole("button", { name: "Reset agent demo data" }).click();
  await expect(page.locator("[data-toast]")).toContainText("Agent demo data reset");
  await expect(recent(page)).toHaveCount(3);
});

test("opening a room says Rooms arrive in Phase 6", async ({ page }) => {
  await open(page, "agentrooms");
  const hub = hubOf(page);
  await expect(hub).toContainText("No agent process, worktree or merge is real.");
  await hub.getByRole("button", { name: /^DevPulse — API v2 .*Review required/ }).click();
  await expect(page.locator("[data-toast]")).toContainText("Not built yet (Phase 6)");
  await expect(page.locator("[data-toast]")).toContainText("Agent Rooms arrive in Phase 6. This prototype is simulated.");
});

test("keyboard only: Spine to a saved preference", async ({ page }) => {
  await open(page);
  const tabTo = async (target: Locator) => {
    for (let i = 0; i < 80; i++) {
      if (await target.evaluate((el) => el === document.activeElement)) return;
      await page.keyboard.press("Tab");
    }
    throw new Error("not reachable with Tab");
  };
  const hub = hubOf(page);
  await tabTo(page.getByRole("button", { name: "Agent Hub", exact: true }));
  await page.keyboard.press("Enter");
  await tabTo(hub.getByRole("button", { name: "Preferences", exact: true }));
  await page.keyboard.press("Enter");
  await tabTo(hub.getByRole("button", { name: "Tell me when I stop a session" }));
  await page.keyboard.press("Enter");
  await tabTo(hub.getByRole("button", { name: "Save preferences" }));
  await page.keyboard.press("Enter");
  await expect(hub.getByRole("status")).toHaveText("Preferences saved");
  expect(JSON.parse((await stored(page))!).opts.stop).toBe(true);
});

test("Settings: Reset demo setup also clears the saved agent data", async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    localStorage.setItem("mosaic.agents.v1", '{"v":1,"def":"gemini"}');
    (window as unknown as { __shell: { getState(): { open(app: string): void } } }).__shell.getState().open("settings");
  });
  const win = page.getByTestId("win-settings");
  await win.getByRole("navigation", { name: "Settings categories" }).getByRole("button", { name: /^Users and startup/ }).click();
  await win.getByRole("button", { name: "Reset…" }).click();
  await Promise.all([page.waitForEvent("load"), win.getByRole("button", { name: "Reset and reload" }).click()]);
  expect(await stored(page)).toBeNull();
});

// ---- Task 6: acceptance ----
type Q = { kind: "grant" | "install" | "locate"; agent: string };
type Hooks = {
  __agents: { getState(): { show(p: string, d?: string): void; ask(q: Q): void; forget(id: string): void } };
  __shell: { setState(s: object): void };
  __scheduler: { manual(): void; step(ms: number): void };
};
const detail = (page: Page, id: string) => page.evaluate((a) => (window as unknown as Hooks).__agents.getState().show("detail", a), id);
const ask = (page: Page, q: Q) => page.evaluate((s) => (window as unknown as Hooks).__agents.getState().ask(s), q);

test("the install sheet shows the command; Cancel changes nothing, approval ends signed out", async ({ page }) => {
  await open(page, "hub");
  await page.evaluate(() => {
    const w = window as unknown as Hooks;
    w.__scheduler.manual();
    w.__agents.getState().forget("codex");
  });
  await detail(page, "codex");
  const hub = hubOf(page);
  const review = hub.getByRole("button", { name: "Review install command" });
  await review.click();
  const sheet = page.getByRole("alertdialog", { name: "Install Codex?" });
  await expect(sheet.getByRole("button", { name: "Decide later" })).toBeFocused();
  await expect(sheet).toContainText("simulated, nothing is downloaded or run");
  await sheet.getByRole("button", { name: "Cancel" }).click();
  await expect(sheet).toHaveCount(0);
  await expect(review).toBeVisible();
  await review.click();
  await sheet.getByRole("button", { name: "Run installer" }).click();
  await expect(hub.getByRole("status")).toContainText("Installing (simulated)");
  await page.evaluate(() => (window as unknown as Hooks).__scheduler.step(3000));
  await expect(hub.getByRole("button", { name: "Connect with OpenAI" })).toBeVisible();
});

test("the locate sheet: Escape changes nothing, using the file ends signed out", async ({ page }) => {
  await open(page, "hub");
  await detail(page, "agy");
  const hub = hubOf(page);
  const locate = hub.getByRole("button", { name: "Locate an existing install" });
  await locate.click();
  const sheet = page.getByRole("alertdialog", { name: /^Use this .+ install\?$/ });
  await expect(sheet.getByRole("button", { name: "Decide later" })).toBeFocused();
  await expect(sheet).toContainText("simulated");
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await expect(locate).toBeVisible();
  await locate.click();
  await sheet.getByRole("button", { name: "Use this file" }).click();
  await expect(hub.getByRole("button", { name: /^Connect with / })).toBeVisible();
});

const axe = async (page: Page, theme: "dark" | "light") => {
  await page.evaluate((t) => (window as unknown as Hooks).__shell.setState({ themeOverride: t }), theme);
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
};
const SHEETS: Q[] = [{ kind: "grant", agent: "claude" }, { kind: "install", agent: "codex" }, { kind: "locate", agent: "agy" }];
for (const theme of ["dark", "light"] as const) {
  for (const scene of ["hub", "agentadd", "agentconnect", "agentprefs", "agentrooms"])
    test(`axe: ${scene} ${theme}`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" }); // no mid-fade colours
      await open(page, scene);
      await expect(hubOf(page).locator("h1")).toBeVisible();
      await axe(page, theme);
    });
  for (const q of SHEETS)
    test(`axe: ${q.kind} sheet ${theme}`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await open(page, "hub");
      await ask(page, q);
      await expect(page.getByRole("alertdialog")).toBeVisible();
      await axe(page, theme);
    });
}

for (const off of [null, "motion", "transparency"] as const)
  test(`hub with ${off ? `Reduce ${off}` : "effects on"}`, async ({ page }) => {
    if (off) await page.addInitScript((k) => localStorage.setItem("mosaic.system.v1", JSON.stringify({ v: 1, [k]: "off" })), off);
    await open(page, "hub");
    await ask(page, SHEETS[0]);
    const sheet = page.getByRole("alertdialog");
    await expect(sheet).toBeVisible();
    const got = await page.evaluate(() => {
      const all = [...document.querySelectorAll("[data-testid=win-hub], [data-testid=win-hub] *, [role=alertdialog], [role=alertdialog] *")].map((e) => getComputedStyle(e));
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
    await expect(sheet.getByRole("button", { name: "Allow access" })).toBeVisible();
  });

import { expect, test, type Page } from "@playwright/test";

type Modes = { getState(): Record<string, (...a: unknown[]) => unknown> & { run: { state: string; at: number } | null; active: string | null } };
type Hooks = { __modes: Modes; __shell: { getState(): { layer: string | null; sets: Record<string, { app: string; min: boolean }[]> } }; __scheduler: { manual(): void; step(ms: number): void } };
const open = async (page: Page, scene = "") => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(scene ? `/?scene=${scene}` : "/");
  await page.waitForFunction(() => "__modes" in window);
};
const run = (page: Page) => page.evaluate(() => (window as unknown as Hooks).__modes.getState().run);
const stored = (page: Page) => page.evaluate(() => localStorage.getItem("mosaic.modes.v1"));

test("the review changes nothing: Escape, the backdrop and Cancel close it without applying", async ({ page }) => {
  await open(page);
  const before = await page.evaluate(() => JSON.stringify((window as unknown as Hooks).__shell.getState().sets));
  await page.evaluate(() => (window as unknown as Hooks).__modes.getState().review("study"));
  const dialog = page.getByRole("dialog", { name: "Review mode changes" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("Simulated");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page.evaluate(() => (window as unknown as Hooks).__modes.getState().review("study"));
  await page.getByRole("button", { name: "Close Review mode changes" }).click({ position: { x: 6, y: 6 } });
  await expect(dialog).toBeHidden();
  expect(await run(page)).toBeNull();
  expect(await page.evaluate(() => JSON.stringify((window as unknown as Hooks).__shell.getState().sets))).toBe(before);
  expect(await stored(page)).toBeNull();
});

test("Ctrl Alt M opens the switcher and Escape closes it without applying", async ({ page }) => {
  await open(page);
  await page.locator("main").click({ position: { x: 700, y: 400 } });
  await page.keyboard.press("Control+Alt+m");
  await expect(page.getByRole("dialog", { name: "Switch mode" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Switch mode" })).toBeHidden();
  expect(await run(page)).toBeNull();
});

test("a blocked row opens its target and closes the review; nothing is substituted", async ({ page }) => {
  await open(page);
  await page.waitForFunction(() => "__software" in window);
  await page.evaluate(() => {
    const w = window as unknown as { __software: { getState(): { uninstall(id: string): void } }; __modes: Modes };
    w.__software.getState().uninstall("libreoffice");
    w.__modes.getState().review("study", { layout: "writing" });
  });
  const dialog = page.getByRole("dialog", { name: "Review mode changes" });
  await expect(dialog).toContainText("LibreOffice is not installed");
  await expect(dialog.getByRole("checkbox", { name: /Open LibreOffice/ })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Open in Software Center" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId("win-store")).toBeVisible();
  expect(await run(page)).toBeNull();
});

const win = (page: Page) => page.getByTestId("win-modes");
const openModes = async (page: Page) => {
  await open(page);
  await page.getByRole("button", { name: "Modes", exact: true }).click();
  await expect(win(page)).toBeVisible();
};

test("the Modes window lists built-in and custom modes; a built-in mode cannot be deleted", async ({ page }) => {
  await openModes(page);
  await expect(win(page).getByRole("navigation", { name: "Modes" })).toContainText("Developer");
  await win(page).getByRole("button", { name: "Study", exact: true }).click();
  await expect(win(page).getByRole("button", { name: "Delete" })).toHaveCount(0);
  await expect(win(page).getByRole("button", { name: "Reset to original" })).toBeVisible();
  await win(page).getByRole("button", { name: /Weekend Side Projects/ }).click();
  await expect(win(page).getByRole("button", { name: "Delete" })).toBeVisible();
});

test("deleting a custom mode asks first and says it cannot be restored", async ({ page }) => {
  await openModes(page);
  await win(page).getByRole("button", { name: /Weekend Side Projects/ }).click();
  await win(page).getByRole("button", { name: "Delete" }).click();
  const ask = win(page).getByRole("alertdialog", { name: "Delete mode" });
  await expect(ask).toContainText("cannot be restored");
  await ask.getByRole("button", { name: "Keep it" }).click();
  await expect(ask).toHaveCount(0);
  await expect(win(page).getByRole("navigation", { name: "Modes" })).toContainText("Weekend Side Projects");
  await win(page).getByRole("button", { name: "Delete" }).click();
  await ask.getByRole("button", { name: "Delete mode" }).click();
  await expect(win(page).getByRole("navigation", { name: "Modes" })).not.toContainText("Weekend Side Projects");
});

test("the builder cannot save an empty or duplicate name and says why", async ({ page }) => {
  await openModes(page);
  await win(page).getByRole("button", { name: "New custom mode" }).click();
  await win(page).getByRole("button", { name: "Create mode" }).click();
  await expect(win(page).getByRole("status")).toContainText("Give the mode a name.");
  await win(page).getByLabel("Mode name").fill("study");
  await win(page).getByRole("button", { name: "Create mode" }).click();
  await expect(win(page).getByRole("status")).toContainText("Another mode already uses that name.");
  await win(page).getByLabel("Mode name").fill("a".repeat(41));
  await win(page).getByRole("button", { name: "Create mode" }).click();
  await expect(win(page).getByRole("status")).toContainText("40 characters");
  await win(page).getByLabel("Mode name").fill("Reading night");
  await win(page).getByRole("button", { name: "Create mode" }).click();
  await expect(win(page).getByRole("status")).toContainText("Created Reading night.");
  await expect(win(page).getByRole("navigation", { name: "Modes" })).toContainText("Reading night");
  expect(await stored(page)).toContain("Reading night");
});

test("Suggestions: the toggle, Never and Allow again", async ({ page }) => {
  await openModes(page);
  await win(page).getByRole("button", { name: "Suggestions" }).click();
  const sw = win(page).getByRole("switch");
  await expect(sw).toHaveAttribute("aria-checked", "true");
  await sw.click();
  await expect(sw).toHaveAttribute("aria-checked", "false");
  await sw.click();
  await page.evaluate(() => (window as unknown as Hooks).__modes.getState().hint("study"));
  await page.evaluate(() => (window as unknown as Hooks).__modes.getState().hintNever());
  await expect(win(page).getByRole("button", { name: /Allow again/ })).toBeVisible();
  await win(page).getByRole("button", { name: /Allow again/ }).click();
  await expect(win(page).getByText("Nothing is blocked.")).toBeVisible();
});

const hint = (page: Page, space: string) => page.evaluate((s) => (window as unknown as Hooks).__modes.getState().hint(s), space);
const card = (page: Page) => page.getByRole("status", { name: "Mode suggestion" });

test("a suggestion card appears, 'Switch' changes settings only, and 'Not now' hides it for that workspace", async ({ page }) => {
  await open(page);
  const before = await page.evaluate(() => JSON.stringify((window as unknown as Hooks).__shell.getState().sets));
  await hint(page, "study");
  await expect(card(page)).toContainText("Simulated");
  await card(page).getByRole("button", { name: "Not now" }).click();
  await expect(card(page)).toBeHidden();
  await hint(page, "study");
  await expect(card(page)).toBeHidden();
  await hint(page, "reel");
  await expect(card(page)).toBeVisible();
  await card(page).getByRole("button", { name: "Switch" }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as Hooks).__modes.getState().active)).toBe("creator");
  expect(await page.evaluate(() => JSON.stringify((window as unknown as Hooks).__shell.getState().sets))).toBe(before);
});

test("no suggestion card appears during Focus", async ({ page }) => {
  await open(page, "focus");
  await hint(page, "study");
  await expect(card(page)).toBeHidden();
});

test("'Never' stops that suggestion and Settings can restore it", async ({ page }) => {
  await open(page);
  await hint(page, "study");
  await card(page).getByRole("button", { name: /Never/ }).click();
  await hint(page, "study");
  await expect(card(page)).toBeHidden();
  await page.evaluate(() => (window as unknown as Hooks).__modes.getState().restoreHint("study"));
  await hint(page, "study");
  await expect(card(page)).toBeVisible();
});

const SCENES: [string, (p: Page) => ReturnType<Page["getByText"]>][] = [
  ["modes", (p) => p.getByTestId("win-modes")],
  ["modeBuilder", (p) => p.getByRole("heading", { name: "New mode" })],
  ["modeSuggestions", (p) => p.getByTestId("win-modes").getByRole("switch")],
  ["modeReview", (p) => p.getByRole("dialog", { name: "Review mode changes" })],
  ["modeSwitcher", (p) => p.getByRole("dialog", { name: "Switch mode" })],
  ["modeSuggest", (p) => p.getByRole("status", { name: "Mode suggestion" })],
  ["modeMeeting", (p) => p.getByRole("status", { name: "Meeting privacy" })],
];
for (const [scene, probe] of SCENES) {
  test(`scene ${scene} shows its state and saves nothing`, async ({ page }) => {
    await open(page, scene);
    await expect(probe(page).first()).toBeVisible();
    expect(await stored(page)).toBeNull();
  });
}

// ---- Task 7: acceptance ----
type Sess = { __session: { getState(): { lock(): void } } };
const modes = (page: Page) => page.evaluate(() => (window as unknown as Hooks).__modes.getState() as unknown as { run: { state: string; at: number } | null; list: { id: string }[] });
const call = (page: Page, fn: string, ...a: unknown[]) => page.evaluate(([f, args]) => ((window as unknown as Hooks).__modes.getState() as Record<string, (...x: unknown[]) => unknown>)[f as string](...(args as unknown[])), [fn, a] as const);
const step = (page: Page, ms: number) => page.evaluate((n) => (window as unknown as Hooks).__scheduler.step(n), ms);

test("keyboard only: Spine, Modes, Study, review, toggle an item off, Apply, Undo", async ({ page }) => {
  await open(page);
  await page.evaluate(() => (window as unknown as Hooks).__scheduler.manual());
  const enter = async (target: ReturnType<Page["locator"]>) => {
    await expect(target).toBeVisible();
    const back = await target.evaluate((e) => !!(e.compareDocumentPosition(document.activeElement!) & Node.DOCUMENT_POSITION_FOLLOWING));
    for (let i = 0; i < 250 && !(await target.evaluate((e) => e === document.activeElement)); i++) await page.keyboard.press(back ? "Shift+Tab" : "Tab");
    await expect(target).toBeFocused();
    expect(await target.evaluate((e) => getComputedStyle(e).outlineStyle)).not.toBe("none");
    await page.keyboard.press("Enter");
  };
  const win = page.getByTestId("win-modes");
  await enter(page.getByRole("navigation", { name: "Spine" }).getByRole("button", { name: "Modes", exact: true }));
  await enter(win.getByRole("button", { name: /^Study/ }));
  await enter(win.getByRole("button", { name: "Preview switch" }));
  const dialog = page.getByRole("dialog", { name: "Review mode changes" });
  const box = dialog.getByRole("checkbox").first();
  await enter(box);
  await expect(box).toHaveAttribute("aria-checked", "false");
  await enter(dialog.getByRole("button", { name: /^Apply/ }));
  await step(page, 6000);
  await enter(dialog.getByRole("button", { name: "Undo switch" }));
  await step(page, 6000);
  expect((await page.evaluate(() => (window as unknown as Hooks).__modes.getState().active))).toBe("developer");
});

for (const mode of ["effects on", "reduce motion", "reduce transparency"] as const)
  test(`a run finishes and says so in words, ${mode}`, async ({ page }) => {
    const prefs = { v: 1, motion: mode === "reduce motion" ? "off" : "on", transparency: mode === "reduce transparency" ? "off" : "on" };
    await page.addInitScript((p) => localStorage.setItem("mosaic.system.v1", p), JSON.stringify(prefs));
    await open(page);
    await page.evaluate(() => (window as unknown as Hooks).__scheduler.manual());
    await call(page, "review", "study");
    await call(page, "apply");
    await step(page, 10);
    await expect(page.getByRole("dialog", { name: /Review mode changes|Switching mode/ })).toContainText(/Switching|of \d+/);
    await step(page, 8000);
    await expect(page.getByRole("button", { name: "Undo switch" })).toBeVisible();
    expect((await modes(page)).run?.state).toBe("done");
  });

test("lock mid-run interrupts it and it never resumes by itself", async ({ page }) => {
  await open(page);
  await page.evaluate(() => (window as unknown as Hooks).__scheduler.manual());
  await call(page, "review", "study");
  await call(page, "apply");
  await step(page, 500);
  await page.evaluate(() => (window as unknown as Sess).__session.getState().lock());
  await step(page, 900);
  const r1 = (await modes(page)).run;
  expect(r1?.state).toBe("interrupted");
  await step(page, 10000);
  expect((await modes(page)).run).toEqual(r1);
});

test("a damaged mosaic.modes.v1 gives defaults, never a crash", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  for (const bad of ["{not json", '{"v":1,"list":"x"}', '{"v":1,"list":[{"id":1}],"suggest":{}}', "null"]) {
    await page.addInitScript((v) => localStorage.setItem("mosaic.modes.v1", v), bad);
    await open(page);
    await page.getByRole("navigation", { name: "Spine" }).getByRole("button", { name: "Modes", exact: true }).click();
    await expect(page.getByTestId("win-modes").getByRole("button", { name: /^Study/ })).toBeVisible();
    await page.evaluate(() => localStorage.removeItem("mosaic.modes.v1"));
  }
  expect(errors).toEqual([]);
});

test("Undo after the switched-to custom mode was deleted does not crash", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await open(page);
  await page.evaluate(() => (window as unknown as Hooks).__scheduler.manual());
  await call(page, "newDraft");
  await call(page, "field", "name", "Temp mode");
  await call(page, "save");
  const id = (await modes(page)).list.at(-1)!.id;
  await call(page, "quickSwitch", id);
  await step(page, 8000);
  await call(page, "remove", id);
  await call(page, "undo");
  await step(page, 8000);
  expect(errors).toEqual([]);
  await expect(page.getByTestId("desktop-stage").or(page.locator("main"))).toBeVisible();
});

for (const [name, scene, button] of [["guest", "login", "Start guest session"], ["safe startup", "recovery", "Start in safe startup mode"]] as const)
  test(`${name} starts with no active mode and writes nothing`, async ({ page }) => {
    await open(page, scene);
    if (scene === "login") await page.getByRole("button", { name: /Guest/ }).click();
    await page.getByRole("button", { name: button }).click();
    await page.getByRole("navigation", { name: "Spine" }).getByRole("button", { name: "Modes", exact: true }).click();
    expect(await page.evaluate(() => (window as unknown as Hooks).__modes.getState().active)).toBeNull();
    expect(await stored(page)).toBeNull();
  });

for (const theme of ["", "light"]) for (const scene of ["modes", "modeReview", "modeBuilder", "modeSwitcher", "modeSuggest", "modeSuggestions", "modeMeeting"])
  test(`axe: ${scene} ${theme || "dark"}`, async ({ page }) => {
    await open(page, scene);
    if (theme) await page.evaluate(() => (window as unknown as { __shell: { setState(s: object): void } }).__shell.setState({ themeOverride: "light" }));
    await page.waitForTimeout(800); // theme colours transition
    const AxeBuilder = (await import("@axe-core/playwright")).default;
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  });

test("Edit on the agent row opens the Preferred coding agent group; applying changes the default and starts nothing", async ({ page }) => {
  await open(page);
  type Agents = { getState(): { def: string; sessions: unknown[] } };
  const agents = () => page.evaluate(() => { const a = (window as unknown as { __agents: Agents }).__agents.getState(); return { def: a.def, sessions: a.sessions.length }; });
  const before = await agents();
  const preview = () => page.evaluate(() => (window as unknown as Hooks).__modes.getState().review("developer"));
  await page.evaluate(() => {
    const m = (window as unknown as Hooks).__modes;
    m.getState().editMode("developer");
    m.getState().field("agent", "gemini");
    m.getState().save();
  });
  await preview();
  const dialog = page.getByRole("dialog", { name: "Review mode changes" });
  await dialog.getByRole("button", { name: "Edit setting: Make Gemini CLI the default agent" }).click();
  await expect(win(page).getByRole("heading", { name: "Preferred coding agent" })).toBeVisible();
  expect(await agents()).toEqual(before);
  await preview();
  await dialog.getByRole("button", { name: /^Apply/ }).click();
  await expect(dialog).toContainText("Developer Mode is on");
  expect(await agents()).toEqual({ def: "gemini", sessions: before.sessions });
});

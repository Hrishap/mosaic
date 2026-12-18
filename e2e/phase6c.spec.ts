import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

type Hooks = {
  __shell: { setState(s: object): void };
  __agents: { setState(s: object): void; getState(): { st: object; share: object } };
  __rooms: { getState(): { rooms: { id: string; phase: string; tasks: { st: string }[]; review: Record<string, { state: string }>; merge: { stage: string } }[]; sel: string } };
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
const press = async (page: Page, name: string | RegExp, scope = win(page), exact = false) => {
  await scope.getByRole("button", { name, exact }).first().focus();
  await page.keyboard.press("Enter");
  await focusKept(page);
};
const step = (page: Page, ms: number) => page.evaluate((n) => (window as unknown as Hooks).__scheduler.step(n), ms);
const room = (page: Page) => page.evaluate(() => { const g = (window as unknown as Hooks).__rooms.getState(); return g.rooms.find((x) => x.id === g.sel)!; });

const SCENES = [
  ["review", "Accept remaining files without conflicts"],
  ["roomconflict", "Version to use"],
  ["roomtests", "Result for your current selection"],
  ["roommerge", "Integration console"],
  ["roomsummary", "Room completed"],
] as const;

const a11y = async (page: Page, scene: string, theme: "dark" | "light") => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => localStorage.setItem("mosaic.system.v1", JSON.stringify({ v: 1, theme: "dark", motion: "off", transparency: "off", scale: 100 })));
  await open(page, scene);
  await page.evaluate((t) => (window as unknown as Hooks).__shell.setState({ themeOverride: t }), theme);
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
};

for (const [scene, text] of SCENES)
  test(`?scene=${scene} shows its screen`, async ({ page }) => {
    await open(page, scene);
    await expect(win(page)).toContainText(text);
  });

test("?scene=roomdesk shows four windows", async ({ page }) => {
  await open(page, "roomdesk");
  for (const id of ["room", "roomrev", "code", "term"]) await expect(page.getByTestId(`win-${id}`)).toBeVisible();
});

for (const theme of ["dark", "light"] as const) {
  for (const [scene] of SCENES)
    test(`axe: ${scene} ${theme}`, async ({ page }) => {
      await a11y(page, scene, theme);
      await expect(win(page).locator("h1").first()).toBeVisible();
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    });
  test(`axe: roomdesk ${theme}`, async ({ page }) => {
    await a11y(page, "roomdesk", theme);
    await expect(page.getByTestId("win-roomrev")).toBeVisible();
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  });
}

test("keyboard only: run a room, review, resolve, merge, undo", async ({ page }) => {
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
  // Run the room: approve every ask once until nothing is left to do.
  const asks = win(page).getByRole("button", { name: "Review request" });
  const busy = async () => (await room(page)).tasks.some((t) => ["working", "queued", "waiting"].includes(t.st));
  for (let i = 0; i < 40 && (await busy()); i++) {
    await step(page, 30_000);
    if (await asks.count()) { await press(page, "Review request"); await press(page, "Allow once", sheet(page)); }
  }
  expect(await busy()).toBe(false);

  await press(page, /^Review( \d+)?$/);
  // The list regroups as files are decided, so always take the first one still open.
  const files = win(page).locator("button[data-state]");
  const open1 = win(page).locator('button[data-state="none"], button[data-state="conflict"]');
  expect(await files.count()).toBeGreaterThan(1);
  for (let i = 0; i < 12 && (await open1.count()); i++) {
    await open1.first().focus();
    await page.keyboard.press("Enter");
    const radio = win(page).getByRole("radio", { name: /’s version$/ }).first();
    if (await radio.count()) { await radio.focus(); await page.keyboard.press("Space"); await expect(radio).toBeChecked(); }
    await press(page, "Accepted", win(page), true);
  }
  await expect(open1).toHaveCount(0);
  await expect(files.and(win(page).locator('[data-state="accepted"]'))).toHaveCount(await files.count());

  await press(page, /^Integration/);
  const ack = win(page).getByRole("checkbox", { name: /I know a test fails/ });
  if (await ack.count()) { await ack.focus(); await page.keyboard.press("Enter"); }
  await press(page, "Preview merge");
  await expect(win(page).getByRole("heading", { name: /What will be merged/ })).toBeFocused();
  const confirm = win(page).getByRole("button", { name: "Confirm simulated merge" });
  await expect(confirm).toBeDisabled(); // the guard is the disabled Confirm: until the box is ticked there is nothing to fire
  await page.keyboard.press("Enter");
  expect((await room(page)).merge.stage).toBe("preview");
  const box = win(page).getByRole("checkbox", { name: /I reviewed this summary/ });
  await box.focus();
  await page.keyboard.press("Enter");
  await expect(box).toBeChecked();
  await confirm.focus(); // the button leaves the page while merging, so focus is checked once the merge ends
  await page.keyboard.press("Enter");
  await step(page, 5_000);
  await focusKept(page);
  await expect.poll(async () => (await room(page)).phase).toBe("merged");
  await expect(win(page).getByRole("region", { name: "Room summary" })).toContainText("Merged (simulated)");

  // Cancel path: still merged.
  await press(page, "Undo merge", win(page), true);
  await press(page, "Keep merged");
  expect((await room(page)).phase).toBe("merged");
  // Confirm path: back in review, decisions kept.
  await press(page, "Undo merge", win(page), true);
  await press(page, "Confirm undo merge");
  expect((await room(page)).phase).not.toBe("merged");
  expect(Object.values((await room(page)).review).every((v) => v.state === "accepted")).toBe(true);
  await expect(page.locator("input[type=password]")).toHaveCount(0);
});

test("no password input anywhere in the room window", async ({ page }) => {
  for (const scene of ["review", "roomtests", "roommerge", "roomsummary"]) {
    await open(page, scene);
    for (const tab of ["Overview", "Agent tracks", "Tasks", "Working copies", "Review", "Tests", "Integration"]) {
      await press(page, new RegExp(`^${tab}( \\d+)?$`));
      await expect(page.locator("input[type=password]")).toHaveCount(0);
    }
  }
});

test("merge fails (demo) keeps decisions", async ({ page }) => {
  await open(page, "roommerge");
  await page.evaluate(() => (window as unknown as Hooks).__scheduler.manual());
  const before = (await room(page)).review;
  await expect(win(page)).toContainText("Merge preview"); // the scene opens at the preview
  const box = win(page).getByRole("checkbox", { name: /I reviewed this summary/ });
  await box.focus();
  await page.keyboard.press("Enter");
  await press(page, "Merge fails (demo)");
  await step(page, 5_000);
  await expect(win(page)).toContainText("Merge failed");
  expect((await room(page)).review).toEqual(before);
  expect((await room(page)).phase).not.toBe("merged");
});

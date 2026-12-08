import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  const problems: string[] = [];
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(e.message));
  (page as Page & { problems: string[] }).problems = problems;
  await page.setViewportSize({ width: 1440, height: 900 });
});
test.afterEach(async ({ page }) => {
  expect((page as Page & { problems: string[] }).problems).toEqual([]);
});

const spine = (page: Page) => page.getByRole("navigation", { name: "Spine" });
const launchBtn = (page: Page) => spine(page).getByRole("button", { name: "Applications" });
const launcher = (page: Page) => page.getByRole("dialog", { name: "Applications" });
const field = (page: Page) => page.getByRole("textbox", { name: "Find an application" });

async function openDesktop(page: Page, query = "") {
  await page.goto(`/${query}`);
  await page.waitForFunction(() => "__shell" in window);
  await expect(page.getByTestId("win-code")).toBeVisible();
}
async function openLauncher(page: Page) {
  await openDesktop(page);
  await launchBtn(page).click();
  await expect(field(page)).toBeFocused();
}

test("launcher: the Spine button opens it; typing, Tab and Enter open an app and close the layer", async ({ page }) => {
  await openLauncher(page);
  await page.keyboard.type("files");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(launcher(page)).toHaveCount(0);
  await expect(page.getByTestId("win-files")).toBeVisible();
  await expect(page.getByTestId("win-files").locator("[data-wintab] button").first()).toBeFocused();
});

test("launcher: Esc in the field closes it and focus returns to the Spine button", async ({ page }) => {
  await openLauncher(page);
  await page.keyboard.press("Escape");
  await expect(launcher(page)).toHaveCount(0);
  await expect(launchBtn(page)).toBeFocused();
});

test("launcher: Esc returns focus to where it came from; the scene falls back to the Spine button", async ({ page }) => {
  await openDesktop(page, "?scene=launcher");
  await expect(field(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(launchBtn(page)).toBeFocused();
});

test("launcher: Tab is trapped and no desktop shortcut or menu fires behind it", async ({ page }) => {
  await openLauncher(page);
  for (let i = 0; i < 10; i++) {
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => !!document.activeElement?.closest("[role=dialog]"))).toBe(true);
  }
  await page.keyboard.press("Shift+F10");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await field(page).focus();
  await page.keyboard.press("Shift+Tab");
  expect(await page.evaluate(() => !!document.activeElement?.closest("[role=dialog]"))).toBe(true);
  await page.mouse.click(1200, 400, { button: "right" }); // the dimmed desktop
  await expect(page.getByRole("menu")).toHaveCount(0);
  await launchBtn(page).focus(); // outside the trap: still no window menu
  await page.keyboard.press("Shift+F10");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(launcher(page)).toHaveCount(0);
});

test("launcher: the dimmed desktop closes it; the Spine stays usable by pointer", async ({ page }) => {
  await openLauncher(page);
  await page.mouse.click(1200, 400);
  await expect(launcher(page)).toHaveCount(0);
  await launchBtn(page).click();
  await spine(page).getByRole("button", { name: /^Terminal/ }).click();
  await expect(launcher(page)).toHaveCount(0);
  await expect(page.getByTestId("win-term").locator("[data-wintab] button").first()).toBeFocused();
});

test("launcher: no match says so; Software Center still opens", async ({ page }) => {
  await openLauncher(page);
  await page.keyboard.type("zzz");
  await expect(launcher(page).getByText("No installed application matches. Press Esc to close.")).toBeVisible();
  await launcher(page).getByRole("button", { name: /^Software Center/ }).click();
  await expect(launcher(page)).toHaveCount(0);
  await expect(page.getByTestId("win-store").locator("[data-wintab] button").first()).toBeFocused();
});

for (const how of ["Dismiss", "the timer"] as const) {
  test(`launcher: after ${how} removes a focused toast, Tab returns to the layer and Esc closes it`, async ({ page }) => {
    await openLauncher(page);
    await page.evaluate(() => (window as unknown as { __scheduler: { manual(): void } }).__scheduler.manual());
    const dismiss = page.getByRole("button", { name: "Dismiss" });
    const drop = async () => {
      await page.evaluate(() => (window as unknown as { __shell: { getState(): { say(t: string, b: string, c: string): void } } }).__shell.getState().say("Sample", "A toast over the layer.", "neutral"));
      await dismiss.focus(); // the toast sits above the layer
      if (how === "Dismiss") await page.keyboard.press("Enter");
      else await page.evaluate(() => (window as unknown as { __scheduler: { step(ms: number): void } }).__scheduler.step(7000));
      await expect(dismiss).toHaveCount(0);
    };
    await drop();
    await page.keyboard.press("Tab");
    await expect(field(page)).toBeFocused();
    await drop();
    await page.keyboard.press("Shift+Tab");
    await expect(launcher(page).getByRole("button", { name: /^Software Center/ })).toBeFocused();
    await drop();
    await page.keyboard.press("Escape");
    await expect(launcher(page)).toHaveCount(0);
  });
}

const motion = (page: Page, name = "Applications") =>
  page.getByRole("dialog", { name }).evaluate((el) => {
    const read = (e: Element) => {
      const c = getComputedStyle(e);
      return { name: c.animationName, duration: c.animationDuration, transform: c.transform };
    };
    return { layer: read(el), content: [...el.children].slice(1).map(read) };
  });

test("launcher motion: 180 ms fade and lift by default", async ({ page }) => {
  await openDesktop(page, "?scene=launcher");
  const m = await motion(page);
  expect(m.layer).toMatchObject({ name: expect.stringContaining("fade"), duration: "0.18s" });
  expect(m.content[0]).toMatchObject({ name: expect.stringContaining("lift"), duration: "0.18s" });
});

// Every element whose shadow still carries one of the two ambient layers (docs/03 section 3).
const ambient = (page: Page) =>
  page.evaluate(() => [...document.querySelectorAll("body *")].filter((e) => /0px (24px 48px|12px 28px)/.test(getComputedStyle(e).boxShadow)).length);

const KEY = "mosaic.system.v1";
const prefsOf = (p: Record<string, string> = {}) => JSON.stringify({ v: 1, theme: "dark", motion: "on", transparency: "on", scale: 100, ...p });
const SCENES = [["launcher", "Applications"], ["spaces", "Spaces"], ["history", null]] as const;
const REDUCED: { name: string; prefs?: Record<string, string>; media?: string }[] = [
  { name: "Reduce motion setting", prefs: { motion: "off" } },
  { name: "Reduce transparency setting", prefs: { transparency: "off" } },
  { name: "OS reduced motion", media: "prefers-reduced-motion" },
  { name: "OS reduced transparency", media: "prefers-reduced-transparency" },
];

for (const [scene, dialog] of SCENES) {
  test(`${scene}: by default windows carry the ambient shadow`, async ({ page }) => {
    await openDesktop(page, `?scene=${scene}`);
    expect(await ambient(page)).toBeGreaterThan(0);
  });

  for (const r of REDUCED) {
    test(`${scene}: ${r.name} gives ${dialog ? "a 150 ms layer fade, no transform and " : ""}no ambient shadow`, async ({ page }) => {
      if (r.prefs) await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [KEY, prefsOf(r.prefs)]);
      if (r.media) {
        const cdp = await page.context().newCDPSession(page);
        await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: r.media, value: "reduce" }] });
      }
      await openDesktop(page, `?scene=${scene}`);
      if (r.media) expect(await page.evaluate((q) => matchMedia(q).matches, `(${r.media}: reduce)`)).toBe(true);
      else await expect(page.locator("html")).toHaveAttribute(`data-${Object.keys(r.prefs!)[0]}`, "off");
      expect(await ambient(page)).toBe(0);
      if (!dialog) return; // History is a window, not a layer
      const m = await motion(page, dialog);
      expect(m.layer).toMatchObject({ name: expect.stringContaining("fade"), duration: "0.15s", transform: "none" });
      expect(m.content.length).toBeGreaterThan(0);
      for (const c of m.content) expect(c.name).toBe("none");
      // The launcher panel and Spaces stage never move: nothing in the layer is mid-transform.
      expect(m.content[0].transform).toBe("none");
    });
  }

  for (const theme of ["dark", "light"] as const) {
    test(`${scene} ${theme}, motion off: no console errors, axe 0 violations`, async ({ page }) => {
      await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [KEY, prefsOf({ motion: "off", theme })]);
      await openDesktop(page, `?scene=${scene}`);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished))); // the 150 ms fade
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    });
  }
}

test("spine and hint advertise no shortcut that does not exist", async ({ page }) => {
  await openDesktop(page);
  await expect(page.getByText(/Ctrl Alt/)).toHaveCount(0);
  const named = spine(page).getByRole("button", { name: /Ctrl/ }); // the only two built
  await expect(named).toHaveCount(2);
  await expect(named.first()).toHaveAccessibleName("Search · Ctrl K");
  await expect(named.last()).toHaveAccessibleName("MOSAIC AI · Ctrl Space");
});

for (const theme of ["dark", "light"] as const) {
  test(`launcher ${theme}: axe 0 violations`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openDesktop(page, "?scene=launcher");
    await page.evaluate((t) => (window as unknown as { __shell: { setState(s: object): void } }).__shell.setState({ themeOverride: t }), theme);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await expect(launcher(page)).toBeVisible();
    await launcher(page).evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished))); // the fade
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations).toEqual([]);
  });
}

const history = (page: Page) => page.getByTestId("win-ledger");
const row = (page: Page, id: RegExp) => history(page).getByRole("group", { name: "Actions" }).getByRole("button", { name: id });
const undoBtn = (page: Page) => history(page).getByRole("button", { name: "Undo this action" });
const confirmBox = (page: Page) => history(page).getByRole("alertdialog", { name: "Confirm undo" });

test("history: summary, category filter, final entries say why not, footer", async ({ page }) => {
  await openDesktop(page, "?scene=history");
  await expect(history(page).getByText("5 actions · 3 can be undone")).toBeVisible();
  await expect(history(page).getByText("Simulated: sample actions and your own simulated changes, kept for this session only")).toBeVisible();
  await expect(history(page).getByText("AH-0424 · 14:12")).toBeVisible();
  await expect(history(page).getByText("Simulated sample entry: undo only marks it undone. Nothing else changes.")).toBeVisible();
  await expect(history(page).getByText(/Undo brings back the 11:40 snapshot/)).toHaveCount(0);
  await expect(history(page).getByText("History covers actions MOSAIC performs or tracks. Changes made inside other apps are not listed.")).toBeVisible();
  const rows = history(page).getByRole("group", { name: "Actions" }).getByRole("button");
  await expect(rows).toHaveCount(5);
  await history(page).getByRole("button", { name: "AI", exact: true }).click();
  await expect(rows).toHaveCount(2);
  await row(page, /Ran project test script/).click();
  await expect(history(page).getByText("AH-0423 · 13:55")).toBeVisible();
  await expect(history(page).getByText("This cannot be undone")).toBeVisible();
  await expect(history(page).getByText("A script that has run cannot be taken back.", { exact: false })).toBeVisible();
  await expect(undoBtn(page)).toHaveCount(0);
  await history(page).getByRole("button", { name: "Agent", exact: true }).click();
  await expect(history(page).getByText("No actions in this category today.")).toBeVisible();
});

test("history: undo asks first; keeping changes nothing, confirming marks it undone", async ({ page }) => {
  await openDesktop(page, "?scene=history");
  await undoBtn(page).click();
  await expect(confirmBox(page)).toContainText("Simulated sample entry: confirming only marks it undone. Nothing else changes.");
  await expect(confirmBox(page)).not.toContainText("This returns to");
  await expect(confirmBox(page).getByRole("button", { name: "Keep as is" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(confirmBox(page)).toHaveCount(0);
  await expect(undoBtn(page)).toBeFocused();
  await undoBtn(page).click();
  await confirmBox(page).getByRole("button", { name: "Keep as is" }).click();
  await expect(history(page).getByText("5 actions · 3 can be undone")).toBeVisible();
  await expect(row(page, /Saved snapshot/)).toContainText("Reversible");
  await undoBtn(page).click();
  await confirmBox(page).getByRole("button", { name: "Confirm undo" }).click();
  await expect(history(page).getByText("5 actions · 2 can be undone")).toBeVisible();
  await expect(row(page, /Saved snapshot/)).toContainText("Undone");
  await expect(row(page, /Saved snapshot/)).toBeFocused();
  await expect(row(page, /Saved snapshot/).getByText("Saved snapshot “Current”")).toHaveCSS("text-decoration-line", "line-through");
  await expect(undoBtn(page)).toHaveCount(0);
  await expect(history(page).getByText("After (marked undone; sample, nothing changed)", { exact: true })).toBeVisible();
  await expect(history(page).getByText("Simulated sample entry: it is marked as undone. Nothing else changed.")).toBeVisible();
  await expect(history(page).getByText(/reversed|returns to|was restored/)).toHaveCount(0);
  await expect(history(page).locator("[data-undone=true]")).toHaveCount(0);
});

test("history: an entry with undo data says what it returns to and shows the reversal", async ({ page }) => {
  await openDesktop(page, "?scene=history");
  await page.evaluate(() => {
    const w = window as unknown as { __shell: { getState(): { sets: { study: object[] } } }; __history: { getState(): { record(e: object): string } } };
    w.__history.getState().record({
      cat: "Workspace", title: "Changed the layout", detail: "Thesis", before: "Earlier layout", after: "New layout", can: true, why: "Undo brings back the earlier layout.",
      data: { kind: "layout", space: "study", wins: w.__shell.getState().sets.study },
    });
  });
  await undoBtn(page).click();
  await expect(confirmBox(page)).toContainText("This returns to: Earlier layout. Windows opened or moved into this workspace since are closed. Files are not touched.");
  await expect(history(page).getByText("Undo brings back the earlier layout.")).toBeVisible(); // its own why, not the sample line
  await confirmBox(page).getByRole("button", { name: "Confirm undo" }).click();
  await expect(history(page).getByText("After (reversed: now as before)", { exact: true })).toBeVisible();
  await expect(history(page).getByText("The earlier state was restored.")).toBeVisible();
  await expect(history(page).locator("[data-undone=true]")).toHaveCount(1);
});

test("history: a refused undo shows the reason and leaves the entry reversible", async ({ page }) => {
  await openDesktop(page, "?scene=history");
  await page.evaluate(() =>
    (window as unknown as { __history: { getState(): { record(e: object): string } } }).__history.getState().record({
      cat: "File", title: "Renamed a file", detail: "~/Notes", before: "a", after: "b", can: true, why: "Undo restores the old name.",
      data: { kind: "files", event: { kind: "rename", id: "gone", name: "b", title: "Renamed a file", detail: "~/Notes", before: "a", after: "b" } },
    }),
  );
  await undoBtn(page).click();
  await confirmBox(page).getByRole("button", { name: "Confirm undo" }).click();
  await expect(history(page).getByRole("alert")).toContainText("Nothing was undone");
  await expect(row(page, /Renamed a file/)).toContainText("Reversible");
  await expect(undoBtn(page)).toBeFocused();
  await row(page, /Saved snapshot/).click();
  await expect(history(page).getByRole("alert")).toHaveCount(0);
});

const manual = (page: Page) => page.evaluate(() => (window as unknown as { __scheduler: { manual(): void } }).__scheduler.manual());
const sayUndo = (page: Page) =>
  page.evaluate(() => (window as unknown as { __shell: { getState(): { say(t: string, b: string, tone: string, a: { label: string; run(): void }): void } } }).__shell.getState().say("Next", "x", "mint", { label: "Undo", run() {} }));

test("history: Esc in the confirm closes only the confirm, not the toast or the Arrange panel", async ({ page }) => {
  await openDesktop(page, "?scene=history");
  await manual(page);
  await undoBtn(page).click();
  await sayUndo(page);
  await page.evaluate(() => (window as unknown as { __shell: { setState(s: object): void } }).__shell.setState({ panel: "arrange" }));
  const keep = confirmBox(page).getByRole("button", { name: "Keep as is" });
  await keep.focus();
  await page.keyboard.press("Escape");
  await expect(confirmBox(page)).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: "Arrange this space" })).toBeVisible();
  await expect(page.locator("[data-toast]")).toContainText("Next");
});

test("toast: Esc on a focused toast closes it and focus goes to the Spine", async ({ page }) => {
  await openDesktop(page);
  await manual(page);
  await sayUndo(page);
  await page.locator("[data-toast]").getByRole("button", { name: "Undo" }).focus();
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-toast]")).toHaveText("");
  await expect(launchBtn(page)).toBeFocused();
});

test("toast: a held toast still times out after the desktop unmounts it", async ({ page }) => {
  await openDesktop(page);
  await manual(page);
  await sayUndo(page);
  await page.locator("[data-toast]").getByRole("button", { name: "Undo" }).focus();
  await page.setViewportSize({ width: 600, height: 900 });
  await expect(page.locator("[data-toast]")).toHaveCount(0);
  await page.evaluate(() => (window as unknown as { __scheduler: { step(ms: number): void } }).__scheduler.step(7000));
  expect(await page.evaluate(() => (window as unknown as { __shell: { getState(): { toast: unknown } } }).__shell.getState().toast)).toBeNull();
});

test("history: the Spine button opens the window and focuses it", async ({ page }) => {
  await openDesktop(page);
  await spine(page).getByRole("button", { name: "Action History", exact: true }).click();
  await expect(history(page)).toBeVisible();
  await expect(history(page).locator("[data-wintab] button").first()).toBeFocused();
});

for (const theme of ["dark", "light"] as const) {
  test(`history ${theme}: axe 0 violations, including confirm, undone and refused states`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openDesktop(page, "?scene=history");
    await page.evaluate((t) => (window as unknown as { __shell: { setState(s: object): void } }).__shell.setState({ themeOverride: t }), theme);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    const scan = async () => expect((await new AxeBuilder({ page }).include("[data-testid=win-ledger]").analyze()).violations).toEqual([]);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await undoBtn(page).click();
    await scan();
    await confirmBox(page).getByRole("button", { name: "Confirm undo" }).click();
    await scan();
    await row(page, /Ran project test script/).click();
    await scan();
  });
}

// ---- Shared files data (Task 3). ----
const files = (page: Page) => page.getByTestId("win-files");
const shell = (page: Page, action: "open" | "setSpace", arg: string) =>
  page.evaluate(([a, v]) => (window as unknown as { __shell: { getState(): Record<string, (x: string) => void> } }).__shell.getState()[a](v), [action, arg] as const);
const item = (page: Page, name: string) => files(page).getByRole("option", { name });
const inlineUndo = (page: Page) => files(page).getByRole("button", { name: "Undo", exact: true });
const trashed = /Moved “cleanup-tool\.sh” to Trash/;

async function openDownloads(page: Page) {
  await openDesktop(page);
  await shell(page, "open", "files");
  await files(page).getByRole("button", { name: /^Downloads/ }).click();
}
async function renameTo(page: Page, from: string, to: string) {
  await item(page, from).click();
  await files(page).getByRole("button", { name: "Rename" }).click();
  await files(page).getByRole("textbox", { name: /New name for/ }).fill(to);
  await page.keyboard.press("Enter");
}
async function trashTool(page: Page) {
  await item(page, "cleanup-tool.sh").click();
  await page.keyboard.press("Delete");
  await expect(item(page, "cleanup-tool.sh")).toHaveCount(0);
  await expect(inlineUndo(page)).toBeVisible();
}
async function undoInHistory(page: Page, title: RegExp) {
  await shell(page, "open", "ledger");
  await row(page, title).click();
  await undoBtn(page).click();
  await confirmBox(page).getByRole("button", { name: "Confirm undo" }).click();
}

test("files: History undoes a trashed file and Files stops offering Undo", async ({ page }) => {
  await openDownloads(page);
  await trashTool(page);
  await undoInHistory(page, trashed);
  await expect(row(page, trashed)).toContainText("Undone");
  await expect(item(page, "cleanup-tool.sh")).toHaveCount(1);
  await expect(inlineUndo(page)).toHaveCount(0);
  await expect(files(page).getByRole("status")).toContainText("Undone");
});

test("files: the inline Undo shows the same entry as undone in History", async ({ page }) => {
  await openDownloads(page);
  await trashTool(page);
  await inlineUndo(page).click();
  await expect(item(page, "cleanup-tool.sh")).toHaveCount(1);
  await expect(inlineUndo(page)).toHaveCount(0);
  await expect(files(page).locator(":focus")).toHaveCount(1);
  await shell(page, "open", "ledger");
  await expect(row(page, trashed)).toContainText("Undone");
  await expect(undoBtn(page)).toHaveCount(0);
});

test("files: two workspaces show the same contents", async ({ page }) => {
  await openDownloads(page);
  await renameTo(page, "cleanup-tool.sh", "shared.sh");
  await shell(page, "setSpace", "reel");
  await files(page).getByRole("button", { name: /^Downloads/ }).click();
  await expect(item(page, "shared.sh")).toBeVisible();
  await expect(item(page, "cleanup-tool.sh")).toHaveCount(0);
});

test("files: a refused undo shows the reason in History and changes nothing", async ({ page }) => {
  await openDownloads(page);
  await renameTo(page, "cleanup-tool.sh", "a.sh");
  await renameTo(page, "a.sh", "b.sh");
  const first = /Renamed “cleanup-tool\.sh”/;
  await undoInHistory(page, first);
  await expect(history(page).getByRole("alert")).toContainText("“b.sh” has changed since. Nothing was undone.");
  await expect(row(page, first)).toContainText("Reversible");
  await expect(item(page, "b.sh")).toHaveCount(1);
});

const spaces = (page: Page) => page.getByRole("dialog", { name: "Spaces" });
const layout = (page: Page) =>
  page.evaluate(() => {
    const s = (window as unknown as { __shell: { getState(): { current: string; sets: Record<string, unknown[]> } } }).__shell.getState();
    return { current: s.current, sets: JSON.stringify(s.sets) };
  });
const pick = (page: Page, group: string, name: RegExp) => spaces(page).getByRole("group", { name: group }).getByRole("button", { name });
const tabTo = async (page: Page, target: Locator, key = "Tab") => {
  for (let i = 0; i < 80 && !(await target.evaluate((e) => e === document.activeElement)); i++) await page.keyboard.press(key);
  await expect(target).toBeFocused();
};
const FOOTER = "Restoring replaces this space’s window layout. It does not change files, and unsaved text inside apps is not captured.";

test("spaces: three spaces, saved layouts, missing items in words, footer", async ({ page }) => {
  await openDesktop(page, "?scene=spaces");
  await expect(spaces(page).getByRole("group", { name: "Spaces" }).getByRole("button")).toHaveCount(3);
  await expect(pick(page, "Spaces", /DevPulse/)).toContainText("You are here");
  await expect(spaces(page).getByRole("group", { name: "Saved layouts" }).getByRole("button")).toHaveCount(3);
  const items = spaces(page).getByRole("list", { name: "In this layout" }).getByRole("listitem");
  await expect(items).toHaveCount(6);
  await expect(items.filter({ hasText: "Missing" })).toHaveCount(2);
  await expect(items.filter({ hasText: "Available" })).toHaveCount(4);
  await expect(spaces(page).getByText("2 items are unavailable")).toBeVisible();
  await expect(spaces(page).getByText("reconnect or restart these, or install apps again from Software Center")).toBeVisible();
  await expect(spaces(page).getByRole("button", { name: "Restore 4 available windows" })).toBeVisible();
  await expect(spaces(page).getByRole("button", { name: "Keep working as is" })).toBeVisible();
  await expect(spaces(page).getByText(FOOTER)).toBeVisible();
  await expect(spaces(page).getByText(/^Simulated/)).toBeVisible();
});

test("spaces: keyboard only restore of Friday standup, then the toast Undo returns the previous layout", async ({ page }) => {
  await openDesktop(page, "?scene=spaces");
  await page.evaluate(() => (window as unknown as { __scheduler: { manual(): void } }).__scheduler.manual());
  const before = await layout(page);
  const friday = pick(page, "Saved layouts", /Friday standup/);
  await tabTo(page, friday);
  await page.keyboard.press("Enter");
  await expect(friday).toHaveAttribute("aria-pressed", "true");
  await tabTo(page, spaces(page).getByRole("button", { name: "Restore this layout" }));
  await page.keyboard.press("Enter");
  await expect(spaces(page)).toHaveCount(0);
  await expect(launchBtn(page)).toBeFocused();
  await page.evaluate(() => (window as unknown as { __scheduler: { step(ms: number): void } }).__scheduler.step(500));
  await expect(page.getByTestId("win-term")).toHaveCount(0);
  const undo = page.locator("[data-toast]").getByRole("button", { name: "Undo" });
  await expect(launchBtn(page)).toBeFocused();
  let presses = 0;
  for (; presses < 3 && !(await undo.evaluate((e) => e === document.activeElement)); presses++) await page.keyboard.press("Shift+Tab");
  await expect(undo).toBeFocused();
  expect(await undo.evaluate((e) => getComputedStyle(e).outlineWidth)).toBe("2px");
  // Focus inside the toast holds it, also while moving between its buttons.
  const step = () => page.evaluate(() => (window as unknown as { __scheduler: { step(ms: number): void } }).__scheduler.step(7000));
  await step();
  await page.keyboard.press("Tab"); // Dismiss
  await step();
  await page.keyboard.press("Shift+Tab");
  await expect(undo).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("[data-toast]")).toContainText("Layout undone");
  expect(await layout(page)).toEqual(before);
  await expect(launchBtn(page)).toBeFocused(); // the Undo button left; focus did not fall to body
});

test("spaces: from the Spine Spaces button the toast is three Shift+Tabs away; the toast times out once focus leaves", async ({ page }) => {
  await openDesktop(page);
  await page.evaluate(() => (window as unknown as { __scheduler: { manual(): void } }).__scheduler.manual());
  const button = spine(page).getByRole("button", { name: "Spaces" });
  await button.focus();
  await page.keyboard.press("Enter");
  await spaces(page).getByRole("button", { name: /^Restore 4/ }).press("Enter");
  await expect(button).toBeFocused();
  for (let i = 0; i < 3; i++) await page.keyboard.press("Shift+Tab");
  await expect(page.locator("[data-toast]").getByRole("button", { name: "Dismiss" })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  const undo = page.locator("[data-toast]").getByRole("button", { name: "Undo" });
  await expect(undo).toBeFocused();
  const step = (ms: number) => page.evaluate((n) => (window as unknown as { __scheduler: { step(ms: number): void } }).__scheduler.step(n), ms);
  await step(60000);
  await expect(undo).toBeFocused();
  // The browser window losing focus blurs the button but leaves it active: still held.
  await undo.dispatchEvent("focusout", { bubbles: true });
  await step(60000);
  await expect(undo).toBeFocused();
  // A new action toast lands under the same focus, with no focus event: held too.
  const sayAction = () => page.evaluate(() => (window as unknown as { __shell: { getState(): { say(t: string, b: string, tone: string, a: { label: string; run(): void }): void } } }).__shell.getState().say("Next", "x", "mint", { label: "Undo", run() {} }));
  await sayAction();
  await expect(page.locator("[data-toast]")).toContainText("Next");
  await step(60000);
  await expect(undo).toBeFocused();
  // Dismissed while focused: focus goes to the Spine, and the next toast is not left held.
  await page.locator("[data-toast]").getByRole("button", { name: "Dismiss" }).press("Enter");
  await expect(launchBtn(page)).toBeFocused();
  await sayAction();
  await step(7000);
  await expect(undo).toHaveCount(0);
  await sayAction();
  await undo.focus();
  await button.focus();
  await step(6999);
  await expect(undo).toBeVisible();
  await step(1);
  await expect(undo).toHaveCount(0);
});

test("spaces: switching as it is changes the workspace and no windows", async ({ page }) => {
  await openDesktop(page, "?scene=spaces");
  const before = await layout(page);
  await pick(page, "Spaces", /Thesis/).click();
  await spaces(page).getByRole("button", { name: "Switch to Thesis as it is" }).click();
  await expect(spaces(page)).toHaveCount(0);
  expect(await layout(page)).toEqual({ current: "study", sets: before.sets });
});

test("spaces: Save current state adds and selects a layout", async ({ page }) => {
  await openDesktop(page, "?scene=spaces");
  await spaces(page).getByRole("button", { name: "Save current state" }).click();
  const saved = spaces(page).getByRole("group", { name: "Saved layouts" }).getByRole("button");
  await expect(saved).toHaveCount(4);
  await expect(saved.nth(3)).toContainText("Saved 14:23");
  await expect(saved.nth(3)).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("[data-toast]")).toContainText("Snapshot saved");
});

test("spaces: the Spine button toggles the layer; the desktop menu saves a snapshot", async ({ page }) => {
  await openDesktop(page);
  const button = spine(page).getByRole("button", { name: "Spaces" });
  await button.click();
  await expect(spaces(page)).toBeVisible();
  await expect(button).toHaveAttribute("aria-expanded", "true");
  await button.click();
  await expect(spaces(page)).toHaveCount(0);
  await button.focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect(button).toBeFocused();
  await page.mouse.click(1200, 880, { button: "right" });
  await page.getByRole("menuitem", { name: "Save a snapshot of DevPulse" }).click();
  await expect(page.locator("[data-toast]")).toContainText("Snapshot saved");
  await button.click();
  await expect(spaces(page).getByRole("group", { name: "Saved layouts" }).getByRole("button")).toHaveCount(4);
});

for (const theme of ["dark", "light"] as const) {
  test(`spaces ${theme}: axe 0 violations, also with the Undo toast`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openDesktop(page, "?scene=spaces");
    await page.evaluate((t) => (window as unknown as { __shell: { setState(s: object): void } }).__shell.setState({ themeOverride: t }), theme);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    const clean = async () => {
      await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    };
    await clean();
    await pick(page, "Saved layouts", /Friday standup/).click();
    await spaces(page).getByRole("button", { name: "Restore this layout" }).click();
    await expect(page.locator("[data-toast]").getByRole("button", { name: "Undo" })).toBeVisible();
    await clean();
  });
}

// ---- Moving windows between workspaces (Task 5). ----
const tabOf = (page: Page, name: string) => page.getByRole("button", { name: new RegExp(`^${name} .* window:`) });
const targets = (page: Page, name: string) => page.getByRole("group", { name: `Drop ${name} on a target: move it, or ask MOSAIC AI` });
const toThesis = (page: Page, name: string) => targets(page, name).locator('[data-drop="study"]');
const middle = async (l: Locator) => {
  const b = (await l.boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};
async function dragOverThesis(page: Page, name: string) {
  const from = await middle(tabOf(page, name));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x, from.y + 40, { steps: 3 });
  const to = await middle(toThesis(page, name));
  await page.mouse.move(to.x, to.y, { steps: 5 });
  await expect(toThesis(page, name)).toHaveAttribute("data-over", "true");
}
async function typeInTerminal(page: Page) {
  const input = page.getByTestId("win-term").getByRole("textbox", { name: "Terminal command" });
  await input.fill("echo moved-with-me");
  await input.press("Enter");
  await expect(page.getByTestId("win-term").getByRole("log")).toContainText("echo moved-with-me");
  return (await page.getByTestId("win-term").elementHandle())!;
}
async function expectMovedToThesis(page: Page, node: Awaited<ReturnType<typeof typeInTerminal>>) {
  await expect(page.locator("[data-toast]")).toContainText("Moved Terminal to Thesis");
  await expect(page.getByTestId("win-term")).toHaveCount(0);
  await page.getByRole("tab", { name: /Thesis/ }).click();
  await expect(page.getByTestId("win-term").getByRole("log")).toContainText("echo moved-with-me");
  expect(await node.evaluate((n) => n.isConnected && n.getAttribute("data-testid"))).toBe("win-term"); // never remounted
}

for (const [w, h] of [[1440, 900], [1800, 1125]] as const) {
  test(`move: dragging a tab onto a workspace target moves the window at ${w}x${h}`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await openDesktop(page);
    const node = await typeInTerminal(page);
    await expect(targets(page, "Terminal")).toHaveCount(0);
    await dragOverThesis(page, "Terminal");
    const box = (await toThesis(page, "Terminal").boundingBox())!;
    expect([box.width, box.height].map(Math.round)).toEqual([236, 64].map((n) => Math.round(n * (w / 1440))));
    await expect(page.getByTestId("snap-ghost")).toHaveAttribute("data-on", "false");
    await page.mouse.up();
    await expect(targets(page, "Terminal")).toHaveCount(0);
    await expectMovedToThesis(page, node);
  });
}

test("move: the window menu does the same by keyboard", async ({ page }) => {
  await openDesktop(page);
  const node = await typeInTerminal(page);
  await tabOf(page, "Terminal").focus();
  await page.keyboard.press("Shift+F10");
  await expect(page.getByRole("menu", { name: "Terminal" })).toBeVisible();
  const item = page.getByRole("menuitem", { name: /^Move to Thesis/ });
  for (let i = 0; i < 8 && !(await item.evaluate((n) => n === document.activeElement)); i++) await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(launchBtn(page)).toBeFocused();
  await expectMovedToThesis(page, node);
});

test("move: Browser to Thesis is refused in amber and the window stays", async ({ page }) => {
  await openDesktop(page);
  const before = (await page.getByTestId("win-web").boundingBox())!;
  await dragOverThesis(page, "Browser");
  await page.mouse.up();
  await expect(page.locator("[data-toast] [data-tone]")).toHaveAttribute("data-tone", "amb");
  await expect(page.locator("[data-toast]")).toContainText("Browser is already open in Thesis");
  await expect.poll(async () => (await page.getByTestId("win-web").boundingBox())!.x).toBe(before.x);
});

test("move: Esc mid-drag over a target moves nothing", async ({ page }) => {
  await openDesktop(page);
  const before = (await page.getByTestId("win-term").boundingBox())!;
  await dragOverThesis(page, "Terminal");
  await page.keyboard.press("Escape");
  await expect(targets(page, "Terminal")).toHaveCount(0);
  await page.mouse.up();
  await expect.poll(async () => (await page.getByTestId("win-term").boundingBox())!.x).toBe(before.x);
  await expect(page.getByTestId("away-study-term")).toHaveCount(0);
  await expect(page.locator("[data-toast]")).toHaveText("");
});

for (const theme of ["dark", "light"] as const) {
  test(`move ${theme}: axe 0 violations with the drop targets showing`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openDesktop(page);
    await page.evaluate((t) => (window as unknown as { __shell: { setState(s: object): void } }).__shell.setState({ themeOverride: t }), theme);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await dragOverThesis(page, "Terminal");
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await page.keyboard.press("Escape");
    await page.mouse.up();
  });
}

const moveUndo = (page: Page) => page.locator("[data-toast]").getByRole("button", { name: "Undo" });
async function undoFromSpine(page: Page) {
  await expect(launchBtn(page)).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Shift+Tab");
  await expect(moveUndo(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("[data-toast]")).toContainText("Move undone");
  await expect(launchBtn(page)).toBeFocused();
}

test("move: after a pointer drop the Spine has focus; Shift+Tab reaches Undo, which brings the same window back", async ({ page }) => {
  await openDesktop(page);
  const node = await typeInTerminal(page);
  await dragOverThesis(page, "Terminal");
  await page.mouse.up();
  await undoFromSpine(page);
  await expect(page.getByTestId("win-term").getByRole("log")).toContainText("echo moved-with-me");
  expect(await node.evaluate((n) => n.isConnected && n.getAttribute("data-testid"))).toBe("win-term");
  await expect(page.getByTestId("away-study-term")).toHaveCount(0);
});

test("move: after a pointer drop Esc dismisses the toast", async ({ page }) => {
  await openDesktop(page);
  await dragOverThesis(page, "Terminal");
  await page.mouse.up();
  await expect(moveUndo(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-toast]")).toHaveText("");
});

test("move: a keyboard move is undone by keyboard", async ({ page }) => {
  await openDesktop(page);
  await tabOf(page, "Terminal").focus();
  await page.keyboard.press("Shift+F10");
  await page.getByRole("menuitem", { name: /^Move to Thesis/ }).press("Enter");
  await undoFromSpine(page);
  await expect(page.getByTestId("win-term")).toBeVisible();
});

// ---- Phase 2a acceptance: docs/01 demo steps 1, 2 and 6 without a pointer. ----
test("demo, keyboard only: desktop, restore a DevPulse snapshot, trash a file, undo it from History", async ({ page }) => {
  await openDesktop(page); // step 1
  const press = async (target: Locator, key = "Tab") => {
    for (let i = 0; i < 200 && !(await target.evaluate((e) => e === document.activeElement)); i++) await page.keyboard.press(key);
    await expect(target).toBeFocused();
    expect(await target.evaluate((e) => getComputedStyle(e).outlineStyle)).not.toBe("none");
    await page.keyboard.press("Enter");
  };

  // Step 2: open Spaces and restore a saved DevPulse layout.
  await press(spine(page).getByRole("button", { name: "Spaces" }));
  await press(pick(page, "Saved layouts", /Friday standup/));
  await press(spaces(page).getByRole("button", { name: "Restore this layout" }));
  await expect(spaces(page)).toHaveCount(0);
  await expect(page.getByTestId("win-term")).toHaveCount(0);

  // A file change to undo: open Files from the launcher and trash a file.
  await press(launchBtn(page), "Shift+Tab");
  await expect(field(page)).toBeFocused();
  await page.keyboard.type("files");
  await press(launcher(page).getByRole("button", { name: /^Files/ }));
  await expect(files(page)).toBeVisible();
  await press(files(page).getByRole("button", { name: /^Downloads/ }));
  const option = files(page).getByRole("option").first();
  for (let i = 0; i < 40 && !(await option.evaluate((e) => e === document.activeElement)); i++) await page.keyboard.press("Tab");
  await expect(option).toBeFocused();
  const target = item(page, "cleanup-tool.sh");
  for (let i = 0; i < 20 && !(await target.evaluate((e) => e === document.activeElement)); i++) await page.keyboard.press("ArrowDown");
  await expect(target).toBeFocused();
  await page.keyboard.press("Space"); // Tab only focuses; Space selects
  await expect(target).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Delete");
  await expect(target).toHaveCount(0);

  // Step 6: undo the move from Action History.
  await press(spine(page).getByRole("button", { name: "Action History" }), "Shift+Tab");
  await expect(history(page).locator("[data-wintab] button").first()).toBeFocused();
  await press(row(page, trashed));
  await press(undoBtn(page));
  await expect(confirmBox(page).getByRole("button", { name: "Keep as is" })).toBeFocused();
  await press(confirmBox(page).getByRole("button", { name: "Confirm undo" }), "Shift+Tab");
  await expect(row(page, trashed)).toContainText("Undone");
  await expect(item(page, "cleanup-tool.sh")).toHaveCount(1);
});

test("history: the Spine shows it on its own button only; minimizing returns focus there", async ({ page }) => {
  await openDesktop(page, "?scene=history");
  const button = spine(page).getByRole("button", { name: "Action History" });
  await expect(spine(page).getByRole("button", { name: /^History/ })).toHaveCount(0);
  await expect(button).toHaveAttribute("aria-current", "true");
  await history(page).getByRole("button", { name: "Minimize History" }).press("Enter");
  await expect(history(page)).toHaveAttribute("data-min", "true");
  await expect(button).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(history(page)).toHaveAttribute("data-min", "false");
});

test("spaces: layout pictures keep each app's surface; the browser page is light and the terminal dark", async ({ page }) => {
  await openDesktop(page, "?scene=spaces");
  const light = async (app: string) => {
    const rgb = await spaces(page).locator(`[data-mini="${app}"]`).first().evaluate((e) => getComputedStyle(e).backgroundColor);
    return rgb.match(/\d+/g)!.slice(0, 3).reduce((a, n) => a + Number(n), 0) / 3;
  };
  expect(await light("web")).toBeGreaterThan(220);
  expect(await light("term")).toBeLessThan(40);
});

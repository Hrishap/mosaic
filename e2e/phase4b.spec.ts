import { expect, test, type Locator, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

type Hooks = { __memory: { getState(): { show(): void } & Record<string, (...args: unknown[]) => void> }; __scheduler: { manual(): void; step(ms: number): void } };
const open = async (page: Page, scene: string) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(scene ? `/?scene=${scene}` : "/");
  await page.waitForFunction(() => "__memory" in window);
};
const memory = (page: Page) => page.getByTestId("win-memory");
const row = (page: Page, path: string) => memory(page).locator(`[data-source="${path}"]`);
const manual = (page: Page) => page.evaluate(() => (window as unknown as Hooks).__scheduler.manual());
const step = (page: Page, ms: number) => page.evaluate((n) => (window as unknown as Hooks).__scheduler.step(n), ms);
const stored = (page: Page) => page.evaluate(() => localStorage.getItem("mosaic.memory.v1"));

test("an added folder is scanned until it is up to date, and a scene writes nothing", async ({ page }) => {
  await open(page, "memorySources");
  await manual(page);
  await memory(page).getByRole("button", { name: "Add folder" }).click();
  await memory(page).getByRole("button", { name: "~/Research" }).click();
  await expect(row(page, "~/Research")).toContainText("Scanning files");
  await step(page, 1300 * 10);
  await expect(row(page, "~/Research")).toContainText("Up to date");
  expect(await stored(page)).toBeNull();
});

test("the person's own folders are kept across a reload", async ({ page }) => {
  await open(page, "");
  await page.evaluate(() => (window as unknown as Hooks).__memory.getState().show());
  await memory(page).getByRole("button", { name: "Indexed sources" }).click();
  await memory(page).getByRole("button", { name: "Add folder" }).click();
  await memory(page).getByRole("button", { name: "~/Research" }).click();
  expect(await stored(page)).toContain("~/Research");
  await page.reload();
  await page.waitForFunction(() => "__memory" in window);
  await page.evaluate(() => (window as unknown as Hooks).__memory.getState().show());
  await memory(page).getByRole("button", { name: "Indexed sources" }).click();
  await expect(row(page, "~/Research")).toBeVisible();
});

test("a refused path says why in an alert and adds nothing", async ({ page }) => {
  await open(page, "memorySources");
  await memory(page).getByRole("button", { name: "Add folder" }).click();
  const input = memory(page).getByRole("textbox", { name: "Folder path to add" });
  await input.fill("~/.ssh");
  await input.press("Enter");
  await expect(memory(page).getByRole("alert")).toHaveText("That location holds credentials. It is excluded by default and cannot be added.");
  await expect(row(page, "~/.ssh")).toHaveCount(0);
});

test("removing a folder asks first; Keep it changes nothing", async ({ page }) => {
  await open(page, "memorySources");
  const ask = memory(page).getByRole("alertdialog", { name: "Remove folder from Memory" });
  const remove = memory(page).getByRole("button", { name: "Remove from indexing ~/Projects" });
  await remove.click();
  await expect(ask.getByRole("button", { name: "Keep it" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(ask).toHaveCount(0);
  await expect(remove).toBeFocused();
  await remove.click();
  await ask.getByRole("button", { name: "Keep it" }).click();
  await expect(row(page, "~/Projects")).toContainText("1,284 items indexed");
  await remove.click();
  await ask.getByRole("button", { name: "Remove from index" }).click();
  await expect(row(page, "~/Projects")).toHaveCount(0);
});

test("deleting the index asks first; Cancel changes nothing", async ({ page }) => {
  await open(page, "memoryPrivacy");
  const ask = memory(page).getByRole("alertdialog", { name: "Delete memory index" });
  const del = memory(page).getByRole("button", { name: "Delete memory index" });
  await del.click();
  await expect(ask).toContainText("cannot be restored");
  await ask.getByRole("button", { name: "Cancel" }).click();
  await expect(ask).toHaveCount(0);
  await expect(del).toBeFocused();
  await expect(memory(page)).toContainText("184 MB of 2 GB");
  await del.click();
  await ask.getByRole("button", { name: "Delete memory index" }).click();
  await expect(memory(page).getByRole("alert")).toContainText("The memory index is deleted");
  await expect(memory(page)).toContainText("0 MB of 2 GB");
});

for (const [button, title, fix] of [
  ["Search service down", "The search service is not responding", "Restart service"],
  ["Damaged index", "The memory index is damaged", "Rebuild index"],
  ["Storage full", "Not enough space for the index", "Free space"],
])
  test(`problem state: ${button}`, async ({ page }) => {
    await open(page, "memoryPrivacy");
    await memory(page).getByRole("button", { name: button }).click();
    const banner = memory(page).getByRole("alert");
    await expect(banner).toContainText(title);
    await banner.getByRole("button", { name: fix }).click();
    await expect(memory(page).getByText(title)).toHaveCount(0);
  });

test("activity filters, and a retried failure is logged", async ({ page }) => {
  await open(page, "memoryActivity");
  await memory(page).getByRole("button", { name: "Failed 2" }).click();
  await expect(memory(page).locator("[data-activity]")).toHaveCount(2);
  await memory(page).getByRole("button", { name: "Retry slides-week9.pdf" }).click();
  await expect(memory(page).locator("[data-activity]")).toHaveCount(3);
  await expect(memory(page)).toContainText("the file is still damaged");
});

for (const scene of ["memory", "memorySources", "memorySearch", "memoryAsk", "memoryContext", "memoryCollections", "memoryActivity", "memoryPrivacy", "memoryDelete", "memoryEmpty"])
  test(`scene ${scene} opens Memory`, async ({ page }) => {
    await open(page, scene);
    await expect(memory(page)).toContainText("simulated index");
  });

const call = (page: Page, name: string, ...args: unknown[]) =>
  page.evaluate(([n, a]) => (window as unknown as Hooks).__memory.getState()[n](...a), [name, args] as const);
const viewer = (page: Page) => page.getByTestId("win-viewer");
const axe = async (page: Page, win: string, theme: string) => {
  await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
  expect((await new AxeBuilder({ page }).include(win).analyze()).violations).toEqual([]);
};

test("a search result states why it matched", async ({ page }) => {
  await open(page, "memorySearch");
  const hit = memory(page).locator('[data-result="login-flow-v3.png"]');
  await expect(hit).toContainText("Found “login”");
  await expect(hit).toHaveAttribute("aria-pressed", "true");
  await expect(memory(page).getByRole("region", { name: "Preview" })).toContainText("Why it matched");
});

test("an answer lists numbered sources, and with AI off there is none", async ({ page }) => {
  await open(page, "memoryAsk");
  const cites = memory(page).locator("[data-cite]");
  await expect(cites.first()).toContainText("Source 1: ~/");
  await expect(cites.nth(1)).toContainText("Source 2: ~/");
  await expect(memory(page)).toContainText("General model knowledge: not used.");
  await memory(page).getByRole("button", { name: "Exclusions and privacy" }).click();
  await memory(page).getByRole("button", { name: "Disabled" }).click();
  await memory(page).getByRole("navigation", { name: "Memory sections" }).getByRole("button", { name: "Search memory" }).click();
  await expect(memory(page)).toContainText("The assistant is off");
  await expect(cites).toHaveCount(0);
  await expect(memory(page).getByRole("textbox", { name: "Question for the memory assistant" })).toHaveCount(0);
});

test("a viewer loses its content when the folder is revoked", async ({ page }) => {
  await open(page, "memory");
  await call(page, "openFile", "login3");
  await expect(viewer(page)).toContainText("login-flow-v3.png");
  await call(page, "revoke", "downloads");
  await expect(viewer(page)).toContainText("File unavailable");
  expect(await viewer(page).innerHTML()).not.toContain("login-flow-v3");
});

test("a collection never names a file from a revoked folder", async ({ page }) => {
  await open(page, "memoryCollections");
  await expect(memory(page).locator('[data-item="pulse.ts"]')).toBeVisible();
  await call(page, "revoke", "projects");
  await expect(memory(page).locator('[data-item="Unavailable file"]')).toHaveCount(2);
  const html = await memory(page).innerHTML();
  expect(html).not.toContain("pulse.ts");
  expect(html).not.toContain("pulse.test.ts");
});

test("after setup allowed one folder, other collection items are unavailable", async ({ page }) => {
  await open(page, "memory");
  await call(page, "adopt", ["~/Notes"]);
  await call(page, "show", { section: "context", tab: "colls" });
  await expect(memory(page).locator('[data-item="Unavailable file"]')).toHaveCount(3);
  const html = await memory(page).innerHTML();
  expect(html).not.toContain("pulse.ts");
  expect(html).not.toContain("pulse-api-notes");
});

test("deleting a collection asks first", async ({ page }) => {
  await open(page, "memoryCollections");
  const ask = memory(page).getByRole("alertdialog", { name: "Delete collection" });
  const del = memory(page).getByRole("button", { name: "Delete collection" });
  await del.click();
  await expect(ask.getByRole("button", { name: "Keep it" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(ask).toHaveCount(0);
  await expect(del).toBeFocused();
  await del.click();
  await ask.getByRole("button", { name: "Delete list" }).click();
  await expect(memory(page).getByRole("heading", { name: "DevPulse" })).toHaveCount(0);
});

test("moving inside Memory resumes a seeded scan, which a scene alone does not", async ({ page }) => {
  await open(page, "memorySources");
  await manual(page);
  await step(page, 1300 * 5);
  await expect(row(page, "~/Notes")).toContainText("Scanning files");
  await memory(page).getByRole("button", { name: "Overview" }).click();
  await memory(page).getByRole("button", { name: "Indexed sources" }).click();
  await step(page, 1300 * 5);
  await expect(row(page, "~/Notes")).toContainText("Up to date");
});

test("opening a file from the overview clears the search filters", async ({ page }) => {
  await open(page, "memorySearch");
  const type = memory(page).getByRole("combobox", { name: "File type" });
  await type.selectOption("Code");
  await memory(page).getByRole("button", { name: "Overview" }).click();
  await memory(page).getByRole("button", { name: /^standup-2026-11-27\.md/ }).click();
  await expect(type).toHaveValue("Any");
  await expect(memory(page).locator('[data-result="standup-2026-11-27.md"]')).toHaveAttribute("aria-pressed", "true");
});

test("an excluded file type appears in no list and no export", async ({ page }) => {
  await open(page, "memoryPrivacy");
  await memory(page).getByRole("combobox", { name: "Kind of exclusion" }).selectOption("File type");
  const input = memory(page).getByRole("textbox", { name: "Path or file type to exclude" });
  await input.fill(".md");
  await input.press("Enter");
  await memory(page).getByRole("button", { name: "Export memory metadata" }).click();
  await expect(memory(page).getByLabel("Exported metadata")).toContainText("pulse.ts");
  await expect(memory(page).getByLabel("Exported metadata")).not.toContainText("standup-2026-11-27.md");
  await memory(page).getByRole("button", { name: "Indexing activity" }).click();
  await expect(memory(page).locator("[data-activity]").first()).toBeVisible();
  await expect(memory(page)).not.toContainText("standup-2026-11-27.md");
  await memory(page).getByRole("button", { name: "Overview" }).click();
  await expect(memory(page)).toContainText("Recent discoveries");
  await expect(memory(page)).not.toContainText("standup-2026-11-27.md");
});

test("a previewed file's name leaves the search box when its folder is revoked", async ({ page }) => {
  await open(page, "memorySources");
  await memory(page).getByRole("button", { name: "Inspect items ~/Downloads" }).click();
  await memory(page).getByRole("button", { name: /^login-flow-v3.png/ }).click();
  const box = memory(page).getByRole("textbox", { name: "Describe what you are looking for" });
  await expect(box).toHaveValue("login-flow-v3.png");
  await call(page, "revoke", "downloads");
  await expect(box).toHaveValue("");
  expect(await memory(page).innerHTML()).not.toContain("login-flow-v3");
});

test("excluding from the search preview offers Undo without naming the file", async ({ page }) => {
  await open(page, "memorySearch");
  const hit = memory(page).locator('[data-result="login-flow-v3.png"]');
  await memory(page).getByRole("button", { name: "Exclude this file" }).click();
  await expect(hit).toHaveCount(0);
  const done = memory(page).getByRole("status").filter({ hasText: "File excluded from Memory" });
  await expect(done).not.toContainText("login-flow");
  await done.getByRole("button", { name: "Undo" }).click();
  await expect(done).toHaveCount(0);
  await expect(hit).toBeVisible();
});

test("excluding from the viewer offers Undo without naming the file", async ({ page }) => {
  await open(page, "memory");
  await call(page, "openFile", "login3");
  await viewer(page).getByRole("button", { name: "Exclude this file" }).click();
  const done = viewer(page).getByRole("status");
  await expect(done).toContainText("File excluded from Memory");
  expect(await viewer(page).innerHTML()).not.toContain("login-flow-v3");
  await done.getByRole("button", { name: "Undo" }).click();
  await expect(viewer(page)).toContainText("login-flow-v3.png");
});

for (const theme of ["dark", "light"])
  for (const id of ["login3", "ptest", "apinotes", "mock"])
    test(`axe: viewer ${id}, ${theme}`, async ({ page }) => {
      await open(page, "memory");
      await call(page, "openFile", id);
      await expect(viewer(page).getByRole("button", { name: "Reveal in folder" })).toBeVisible();
      await axe(page, '[data-testid="win-viewer"]', theme);
    });

for (const theme of ["dark", "light"])
  for (const scene of ["memory", "memorySources", "memorySearch", "memoryAsk", "memoryContext", "memoryCollections", "memoryActivity", "memoryPrivacy", "memoryDelete", "memoryEmpty"])
    test(`axe: ${scene}, ${theme}`, async ({ page }) => {
      await open(page, scene);
      await expect(memory(page)).toContainText("simulated index");
      await axe(page, '[data-testid="win-memory"]', theme);
    });

test("a folder turned off in Settings leaves global Search, which says why when the index is deleted", async ({ page }) => {
  await open(page, "settings");
  const settings = page.getByTestId("win-settings");
  const search = page.getByRole("dialog", { name: "Universal search" });
  await settings.getByRole("button", { name: /^Memory and index/ }).click();
  await settings.getByRole("switch", { name: "~/Projects" }).click();
  await expect(settings.getByRole("switch", { name: "~/Projects" })).toHaveAttribute("aria-checked", "false");
  await page.keyboard.press("Control+k");
  await search.getByRole("textbox").fill("pulse");
  await expect(search).toContainText("pulse-v2-design.pdf");
  expect(await search.innerHTML()).not.toMatch(/pulse\.ts|pulse\.test\.ts/);
  await page.keyboard.press("Escape");

  const ask = settings.getByRole("alertdialog", { name: "Delete the memory index" });
  const del = settings.getByRole("button", { name: "Delete index…" });
  await del.click();
  await expect(ask.getByRole("button", { name: "Keep index" })).toBeFocused();
  await expect(ask).toContainText("This cannot be undone.");
  await ask.getByRole("button", { name: "Delete index", exact: true }).click();
  // gone, so it cannot be deleted twice; focus lands on what replaced the button
  await expect(del).toHaveCount(0);
  await expect(settings).toContainText("Deleted. Nothing is indexed.");
  await expect(settings.getByText("Deleted", { exact: true })).toBeFocused();
  await page.keyboard.press("Control+k");
  await expect(search.getByRole("alert")).toHaveText("The memory index is deleted, so files are not listed. Rebuild it in Memory.");
  await search.getByRole("textbox").fill("pulse");
  await expect(search).not.toContainText("pulse-v2-design.pdf");
});

for (const [name, scene, button] of [["guest", "login", "Start guest session"], ["safe startup", "recovery", "Start in safe startup mode"]] as const)
  test(`${name} entered from a loaded page shows an empty Memory`, async ({ page }) => {
    await open(page, scene);
    if (scene === "login") await page.getByRole("button", { name: /Guest/ }).click();
    await page.getByRole("button", { name: button }).click();
    await page.getByRole("navigation", { name: "Spine" }).getByRole("button", { name: "Memory", exact: true }).click();
    await expect(memory(page)).toContainText("simulated index");
    expect(await memory(page).innerHTML()).not.toContain("~/Projects");
  });

test("keyboard only: Spine, Memory, add ~/Research, search, open a source, delete the index", async ({ page }) => {
  await open(page, "desktop");
  await manual(page);
  const enter = async (target: Locator) => {
    await expect(target).toBeVisible();
    // Shift+Tab when the target is behind: a full lap of the desktop is slow enough to eat the timeout.
    const back = await target.evaluate((e) => !!(e.compareDocumentPosition(document.activeElement!) & Node.DOCUMENT_POSITION_FOLLOWING));
    for (let i = 0; i < 200 && !(await target.evaluate((e) => e === document.activeElement)); i++) await page.keyboard.press(back ? "Shift+Tab" : "Tab");
    await expect(target).toBeFocused();
    expect(await target.evaluate((e) => getComputedStyle(e).outlineStyle)).not.toBe("none");
    await page.keyboard.press("Enter");
  };
  const section = (name: RegExp) => memory(page).getByRole("navigation", { name: "Memory sections" }).getByRole("button", { name });
  await enter(page.getByRole("navigation", { name: "Spine" }).getByRole("button", { name: "Memory", exact: true }));
  await enter(section(/^Indexed sources/));
  await enter(memory(page).getByRole("button", { name: "Add folder" }));
  await enter(memory(page).getByRole("button", { name: "~/Research" }));
  await step(page, 1300 * 10);
  await expect(row(page, "~/Research")).toContainText("Up to date");
  await enter(section(/^Search memory/));
  await enter(memory(page).getByRole("textbox", { name: "Describe what you are looking for" }));
  await page.keyboard.type("cache survey");
  await enter(memory(page).locator('[data-result="cache-survey.pdf"]'));
  await enter(memory(page).getByRole("button", { name: "Open file" }));
  await expect(viewer(page)).toContainText("~/Research/cache-survey.pdf");
  await enter(section(/^Exclusions and privacy/));
  await enter(memory(page).getByRole("button", { name: "Delete memory index" }));
  const ask = memory(page).getByRole("alertdialog", { name: "Delete memory index" });
  await expect(ask.getByRole("button", { name: "Cancel" })).toBeFocused();
  await enter(ask.getByRole("button", { name: "Delete memory index" }));
  await expect(memory(page).getByRole("alert")).toContainText("The memory index is deleted");
});

for (const mode of ["reduce motion", "OS reduced motion", "reduce transparency"] as const)
  test(`a scan running, ${mode}`, async ({ page }) => {
    const prefs = { v: 1, motion: mode === "reduce motion" ? "off" : "on", transparency: mode === "reduce transparency" ? "off" : "on" };
    await page.addInitScript((p) => localStorage.setItem("mosaic.system.v1", p), JSON.stringify(prefs));
    if (mode === "OS reduced motion") await page.emulateMedia({ reducedMotion: "reduce" });
    await open(page, "memorySources");
    await manual(page);
    await memory(page).getByRole("button", { name: "Add folder" }).click();
    await memory(page).getByRole("button", { name: "~/Research" }).click();
    await step(page, 1300);
    await expect(row(page, "~/Research")).toContainText("Scanning files"); // the state is in words
    await expect(row(page, "~/Research").getByRole("progressbar")).toBeVisible();
    if (mode !== "reduce transparency") await expect.poll(() => page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running").length)).toBe(0);
    // docs/03 section 4: the 48 px ambient shadow goes with either Reduce setting.
    await expect(memory(page).locator('[data-active="true"]:not([data-wintab])')).not.toHaveCSS("box-shadow", /48px/);
    await step(page, 1300 * 10);
    await expect(row(page, "~/Research")).toContainText("Up to date");
  });

test("unreadable saved data still loads the sample folders", async ({ page }) => {
  const problems: string[] = [];
  page.on("pageerror", (e) => problems.push(e.message));
  await page.addInitScript(() => localStorage.setItem("mosaic.memory.v1", "{"));
  await open(page, "");
  await call(page, "show", { section: "sources" });
  await expect(row(page, "~/Projects")).toBeVisible();
  expect(problems).toEqual([]);
});

test("setup with no folders, then Ctrl K, lists no files", async ({ page }) => {
  await open(page, "setupreview"); // Memory still holds the sample folders here
  await page.evaluate(() => (window as unknown as { __session: { getState(): { setGrant(paths: string[]): void } } }).__session.getState().setGrant([]));
  await page.getByRole("button", { name: "Finish setup" }).click();
  await expect(page.getByTestId("session-setup")).toHaveCount(0);
  const search = page.getByRole("dialog", { name: "Universal search" });
  // finishing setup leaves focus on the body, where desktop shortcuts are not heard
  await page.getByRole("navigation", { name: "Spine" }).getByRole("button", { name: "Applications" }).focus();
  await page.keyboard.press("Control+k");
  await search.getByRole("textbox").fill("pulse");
  await expect(search).toContainText("DevPulse"); // spaces and apps still show
  expect(await search.innerHTML()).not.toMatch(/pulse[\w-]*\.(ts|md|pdf|png|json)/);
});

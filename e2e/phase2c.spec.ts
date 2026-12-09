import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";

const KEY = "mosaic.system.v1";
type Hooks = { __shell: { getState(): { openMenu(m: object): void; say(a: string, b: string, c: string): void } } };

const boot = async (page: Page, scene = "") => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/${scene}`);
  await page.waitForFunction(() => "__shell" in window);
};
const spine = (page: Page) => page.getByRole("navigation", { name: "Spine" });
const spineSettings = (page: Page) => spine(page).getByRole("button", { name: "Settings", exact: true });
const settings = (page: Page) => page.getByTestId("win-settings");
const title = (page: Page) => settings(page).getByRole("button", { name: /window: use Alt/ });
const nav = (page: Page, name: string) => settings(page).getByRole("navigation", { name: "Settings categories" }).getByRole("button", { name: new RegExp(`^${name}`) });
const button = (page: Page, name: string) => settings(page).getByRole("button", { name, exact: true });
const press = async (page: Page, target: Locator) => {
  await target.focus();
  await page.keyboard.press("Enter");
};
const open = async (page: Page) => {
  await press(page, spineSettings(page));
  await expect(title(page)).toBeFocused();
};
const stored = (page: Page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? "null"), KEY);
const html = (page: Page) => page.locator("html");

test("settings by keyboard from the Spine: Reduce transparency applies and survives a reload", async ({ page }) => {
  await boot(page);
  await spine(page).getByRole("button", { name: "Arrange windows" }).focus();
  await page.keyboard.press("Tab");
  await expect(spineSettings(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(title(page)).toBeFocused();
  await expect(spineSettings(page)).toHaveAttribute("aria-current", "true");
  await expect(spine(page).locator("[data-spine-app=settings]")).toHaveCount(1);
  await expect(settings(page)).toContainText("Simulated: these change this prototype only, saved in this browser.");
  const sw = settings(page).getByRole("switch", { name: "Reduce transparency" });
  await expect(sw).toHaveAttribute("aria-checked", "false");
  await expect(sw).toHaveText("Off");
  for (let i = 0; i < 40 && !(await sw.evaluate((e) => e === document.activeElement)); i++) await page.keyboard.press("Tab");
  await expect(sw).toBeFocused();
  await page.keyboard.press("Space");
  await expect(sw).toHaveAttribute("aria-checked", "true");
  await expect(sw).toHaveText("On");
  await expect(html(page)).toHaveAttribute("data-transparency", "off");
  await page.reload();
  await expect(html(page)).toHaveAttribute("data-transparency", "off");
});

test("theme: picking a swatch drops a scene override", async ({ page }) => {
  await boot(page, "?scene=light");
  await open(page);
  await expect(button(page, "Light")).toHaveAttribute("aria-pressed", "true");
  await press(page, button(page, "Dark")); // the stored theme is already dark: only the override changes
  await expect(html(page)).toHaveAttribute("data-theme", "dark");
  await expect(button(page, "Dark")).toHaveAttribute("aria-pressed", "true");
});

test("wallpaper and scale apply; the window frame does not grow; reload logs no error", async ({ page }) => {
  const problems: string[] = [];
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(e.message));
  await boot(page);
  await open(page);
  await press(page, button(page, "Clay blocks"));
  for (const space of [/^Thesis/, /^Demo reel/, /^DevPulse/]) {
    await page.getByRole("tab", { name: space }).click();
    await expect(page.getByTestId("wallpaper")).toHaveAttribute("data-wall", "reel");
  }
  const frame = await settings(page).boundingBox();
  await press(page, button(page, "125%"));
  await expect(settings(page).locator("[data-wincontent]")).toHaveCSS("zoom", "1.25");
  expect(await settings(page).boundingBox()).toEqual(frame);
  await press(page, button(page, "Light"));
  await page.reload();
  await expect(page.getByTestId("wallpaper")).toHaveAttribute("data-wall", "reel");
  await expect(html(page)).toHaveAttribute("data-theme", "light");
  expect(problems).toEqual([]);
});

test("unbuilt entry points say their phase; the AI is never offered Settings", async ({ page }) => {
  await boot(page);
  await open(page);
  const cases = [["Modes", "Open Adaptive Modes", 4]] as const;
  for (const [section, name, phase] of cases) {
    await press(page, nav(page, section));
    await expect(nav(page, section)).toHaveAttribute("aria-current", "true");
    await press(page, button(page, name));
    await expect(page.getByRole("status").filter({ hasText: "Not built yet" })).toContainText(`Not built yet (Phase ${phase})`);
  }
  await press(page, nav(page, "Memory"));
  await press(page, button(page, "Open Memory"));
  await expect(page.getByTestId("win-memory")).toContainText("simulated index");
  await title(page).focus();
  await page.keyboard.press("Shift+F10");
  await expect(page.getByRole("menu")).toHaveAccessibleName("Settings");
  await expect(page.getByRole("menuitem", { name: /Ask MOSAIC AI/ })).toHaveCount(0);
});

test("the Spine and desktop menus open Settings and focus it", async ({ page }) => {
  await boot(page);
  await spineSettings(page).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Settings", exact: true }).click();
  await expect(title(page)).toBeFocused();
  await press(page, nav(page, "Windows"));
  await page.evaluate(() => (window as unknown as Hooks).__shell.getState().openMenu({ kind: "desk", x: 400, y: 300 }));
  await page.getByRole("menuitem", { name: /^Wallpaper and appearance/ }).click();
  await expect(nav(page, "Appearance")).toHaveAttribute("aria-current", "true");
  await expect(title(page)).toBeFocused();
});

test("reset: Cancel and Esc keep preferences, confirm restores the defaults", async ({ page }) => {
  await boot(page);
  await open(page);
  await press(page, button(page, "Clay blocks"));
  await press(page, nav(page, "Users"));
  const reset = button(page, "Reset…");
  const box = settings(page).getByRole("alertdialog");
  await press(page, reset);
  await expect(box).toContainText("Clears the preferences saved in this browser and reloads. Everything from this session is lost. This cannot be undone.");
  await expect(box.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(box).toHaveCount(0);
  await expect(reset).toBeFocused();
  await press(page, reset);
  await page.evaluate(() => (window as unknown as Hooks).__shell.getState().say("Simulated check", "body", "neutral"));
  await page.keyboard.press("Escape");
  await expect(box).toHaveCount(0);
  await expect(page.getByRole("status")).toContainText("Simulated check"); // Esc closed the dialog only
  expect((await stored(page)).wallpaper).toBe("reel");
  await press(page, reset);
  await press(page, box.getByRole("button", { name: "Reset and reload" }));
  await expect(settings(page)).toHaveCount(0);
  await expect(page.getByTestId("wallpaper")).toHaveAttribute("data-wall", "dev");
  expect(await stored(page)).toBeNull();
});

test("minimizing Settings returns focus to the Spine button", async ({ page }) => {
  await boot(page);
  await open(page);
  await press(page, button(page, "Minimize Settings"));
  await expect(spineSettings(page)).toBeFocused();
});

for (const scene of ["?scene=settings", "?scene=light"]) {
  test(`axe: every Settings section is clean ${scene}`, async ({ page }) => {
    await boot(page, scene);
    if (scene === "?scene=light") await open(page);
    for (const section of ["Appearance", "Windows", "Memory", "AI", "Modes", "Network", "Software", "Notifications", "Users"]) {
      await press(page, nav(page, section));
      if (section === "Users") await press(page, button(page, "Reset…"));
      expect((await new AxeBuilder({ page }).include("[data-testid=win-settings]").analyze()).violations).toEqual([]);
    }
  });
}

// AI model states
type Hist = { __history: { getState(): { entries: { title: string }[] } } };
const panel = (page: Page) => page.getByRole("dialog", { name: "Ask MOSAIC" });
const askHint = (page: Page) => page.getByRole("button", { name: /Ask MOSAIC$/ });
const sentCount = (page: Page) => page.evaluate(() => (window as unknown as Hist).__history.getState().entries.filter((e) => e.title.startsWith("Sent a request")).length);
const chooseAi = async (page: Page, name: string) => {
  await open(page);
  await press(page, nav(page, "AI"));
  await press(page, button(page, name));
  await press(page, button(page, "Minimize Settings"));
};

test("cloud: the box lists the data and a held Enter on Send once records one entry", async ({ page }) => {
  await boot(page);
  await chooseAi(page, "Ask for cloud");
  await press(page, askHint(page));
  const field = panel(page).getByRole("textbox", { name: "Tell MOSAIC what to do" });
  await expect(panel(page)).toContainText("Cloud model, ask first");
  await field.fill("why is the test failing?");
  await page.keyboard.press("Enter");
  const box = panel(page).getByRole("group", { name: "Send this request?" });
  await expect(box).toContainText("A cloud model provider. Simulated: none is connected.");
  await expect(box).toContainText("why is the test failing?");
  await expect(box).toContainText("Once sent, it cannot be recalled.");
  await expect(box).toContainText("Terminal");
  await expect(box.getByRole("button", { name: "Do not send" })).toBeFocused();
  await expect(page.getByTestId("panel")).toHaveAttribute("data-ai", "waiting");
  expect(await sentCount(page)).toBe(0);
  await page.keyboard.press("Shift+Tab");
  await expect(box.getByRole("button", { name: "Send once" })).toBeFocused();
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(box).toHaveCount(0);
  expect(await sentCount(page)).toBe(1);
  await expect(panel(page).getByRole("log")).toContainText("why is the test failing?");
});

test("cloud: Do not send leaves nothing behind", async ({ page }) => {
  await boot(page);
  await chooseAi(page, "Ask for cloud");
  await press(page, askHint(page));
  await panel(page).getByRole("textbox").fill("why is the test failing?");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter"); // focus is on Do not send
  await expect(panel(page)).toContainText("Not sent. Nothing left this computer.");
  expect(await sentCount(page)).toBe(0);
});

test("disabled: the panel says so, Open Settings lands in the AI section, the hint changes", async ({ page }) => {
  await boot(page);
  await chooseAi(page, "Disabled");
  await expect(askHint(page)).toContainText("AI is off · search still works");
  await press(page, askHint(page));
  await expect(panel(page)).toContainText("AI is disabled");
  await expect(panel(page)).toContainText("Turn it on in Settings");
  await expect(panel(page)).toContainText("AI is disabled. Search and apps still work.");
  await expect(panel(page).getByRole("textbox")).toHaveAttribute("aria-disabled", "true");
  await expect(panel(page).getByRole("button", { name: "Send · Enter" })).toBeDisabled();
  await expect(panel(page).getByRole("button", { name: /Prepare my DevPulse/ })).toHaveCount(0);
  await press(page, panel(page).getByRole("button", { name: "Open Settings" }));
  await expect(panel(page)).toHaveCount(0);
  await expect(nav(page, "AI")).toHaveAttribute("aria-current", "true");
  await expect(title(page)).toBeFocused();
});

for (const theme of ["dark", "light"] as const) {
  test(`axe: AI off and asking are clean (${theme})`, async ({ page }) => {
    await boot(page, theme === "light" ? "?scene=light" : "");
    await chooseAi(page, "Ask for cloud");
    await press(page, askHint(page));
    await panel(page).getByRole("textbox").fill("why is the test failing?");
    await page.keyboard.press("Enter");
    await expect(panel(page).getByRole("group", { name: "Send this request?" })).toBeVisible();
    await page.waitForTimeout(400); // fades would skew contrast
    expect((await new AxeBuilder({ page }).include("[role=dialog]").analyze()).violations).toEqual([]);
    await page.keyboard.press("Escape");
    await chooseAi(page, "Disabled");
    await press(page, askHint(page));
    await page.waitForTimeout(400); // fades would skew contrast
    expect((await new AxeBuilder({ page }).include("[role=dialog]").analyze()).violations).toEqual([]);
  });
}

// Safe Space
type Sched = { __scheduler: { manual(): void; step(ms: number): void }; __history: { getState(): { entries: { title: string; can: boolean }[] } } };
const safe = (page: Page) => page.getByTestId("win-safe");
const sbtn = (page: Page, name: string) => safe(page).getByRole("button", { name, exact: true });
const spineSafe = (page: Page) => spine(page).getByRole("button", { name: "Safe Space", exact: true });
const entries = (page: Page, title: string) => page.evaluate((t) => (window as unknown as Sched).__history.getState().entries.filter((e) => e.title === t).length, title);

test("safe: the scene is idle, all four blocked, and nothing happens by itself", async ({ page }) => {
  await boot(page, "?scene=safe");
  await page.waitForFunction(() => "__scheduler" in window);
  await page.evaluate(() => (window as unknown as Sched).__scheduler.manual());
  await expect(safe(page)).toContainText("Nothing has run yet.");
  await expect(safe(page).getByRole("switch", { name: /./ })).toHaveCount(4);
  for (const t of await safe(page).getByRole("switch").allTextContents()) expect(t).toBe("Blocked");
  await page.evaluate(() => (window as unknown as Sched).__scheduler.step(60_000));
  await expect(safe(page)).toContainText("Nothing has run yet.");
  await expect(safe(page)).toContainText("Simulated: no script runs and nothing is really isolated or sent.");
});

test("safe: keyboard run with a held Enter, closed mid-run, reopened, then discard", async ({ page }) => {
  await boot(page);
  await press(page, spineSafe(page));
  await expect(safe(page)).toBeVisible();
  await press(page, safe(page).getByRole("switch", { name: "Network" }));
  const ask = safe(page).getByRole("alertdialog", { name: "Confirm wider access" });
  await expect(sbtn(page, "Keep blocked")).toBeFocused();
  await expect(ask).toContainText("Allow network access?");
  await page.keyboard.press("Enter");
  await expect(ask).toHaveCount(0);
  await expect(safe(page).getByRole("switch", { name: "Network" })).toHaveText("Blocked");
  await expect(safe(page)).toContainText("A run cannot be taken back. Discard removes what it made.");
  await sbtn(page, "Run inside Safe Space").focus();
  await page.keyboard.down("Enter");
  for (let i = 0; i < 5; i++) await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(sbtn(page, "Stop")).toBeFocused();
  await expect(safe(page)).toContainText("Running in isolation…");
  await press(page, page.getByRole("button", { name: "Close Safe Space" }));
  await expect(safe(page)).toHaveCount(0);
  await press(page, spineSafe(page));
  await expect(safe(page)).toContainText("Run finished", { timeout: 10_000 });
  expect(await entries(page, "Ran cleanup-tool.sh in Safe Space")).toBe(1);
  await expect(sbtn(page, "Keep environment")).toBeFocused();
  await press(page, sbtn(page, "Discard…"));
  await expect(sbtn(page, "Cancel")).toBeFocused();
  await press(page, sbtn(page, "Cancel"));
  await expect(safe(page).getByRole("alertdialog")).toHaveCount(0);
  await press(page, sbtn(page, "Discard…"));
  await press(page, sbtn(page, "Discard"));
  await expect(safe(page)).toContainText("Nothing left inside");
  await expect(safe(page)).toContainText("Environment discarded. Its files no longer exist.");
  expect(await entries(page, "Discarded Safe Space")).toBe(1);
  const finals = await page.evaluate(() => (window as unknown as Sched).__history.getState().entries.filter((e) => /Safe Space/.test(e.title)).map((e) => e.can));
  expect(finals.every((c) => !c)).toBe(true);
});

test("safe: Files and Search open it without running anything", async ({ page }) => {
  await boot(page);
  await page.evaluate(() => (window as unknown as { __shell: { getState(): { open(a: string): void } } }).__shell.getState().open("files"));
  const files = page.getByTestId("win-files");
  await files.getByRole("button", { name: /Downloads/ }).click();
  await files.getByRole("option", { name: /cleanup-tool\.sh/ }).click();
  await expect(files).toContainText("Unverified script. Open runs it in Safe Space only.");
  await files.getByRole("button", { name: "Run in Safe Space" }).click();
  await expect(safe(page)).toContainText("Nothing has run yet.");
  expect(await entries(page, "Ran cleanup-tool.sh in Safe Space")).toBe(0);
  await press(page, page.getByRole("button", { name: "Close Safe Space" }));
  await page.keyboard.press("Control+k");
  await page.getByRole("textbox", { name: /^Search files/ }).fill("sandbox");
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await expect(safe(page)).toContainText("Nothing has run yet.");
});

for (const theme of ["dark", "light"] as const) {
  test(`safe: axe clean in every phase, ${theme}`, async ({ page }) => {
    await boot(page, theme === "light" ? "?scene=light" : "?scene=safe");
    if (theme === "light") await press(page, spineSafe(page));
    const axe = async () => expect((await new AxeBuilder({ page }).include("[data-testid=win-safe]").analyze()).violations).toEqual([]);
    await axe();
    await press(page, safe(page).getByRole("switch", { name: "Your files" }));
    await axe();
    await press(page, sbtn(page, "Keep blocked"));
    await press(page, sbtn(page, "Run inside Safe Space"));
    await axe();
    await expect(safe(page)).toContainText("Run finished", { timeout: 10_000 });
    await axe();
    await press(page, sbtn(page, "Discard…"));
    await axe();
    await press(page, sbtn(page, "Discard"));
    await axe();
  });
}

// ---- Phase 2 acceptance (docs/09, docs/01 demo script). ----
const watch = (page: Page) => {
  const problems: string[] = [];
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(e.message));
  return problems;
};
const prime = (page: Page, prefs: object) =>
  page.addInitScript((v) => localStorage.setItem("mosaic.system.v1", JSON.stringify(v)), { v: 1, theme: "dark", motion: "on", transparency: "on", scale: 100, ...prefs });
// Elements whose shadow still carries one of the two ambient layers (docs/03 section 3).
const ambientCount = (page: Page) =>
  page.evaluate(() => [...document.querySelectorAll("body *")].filter((e) => /0px (24px 48px|12px 28px)/.test(getComputedStyle(e).boxShadow)).length);
const running = (page: Page) => page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running").length);
const emulate = async (page: Page, features: { name: string; value: string }[]) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setEmulatedMedia", { features });
};

const SCENES = ["launcher", "command", "search", "spaces", "history", "safe", "settings", "light"];
const VARIANTS = [
  { name: "effects on", prefs: {}, calm: false },
  { name: "reduce motion", prefs: { motion: "off" }, calm: true },
  { name: "reduce transparency", prefs: { transparency: "off" }, calm: true },
  { name: "OS reduced motion", prefs: {}, calm: true, os: [{ name: "prefers-reduced-motion", value: "reduce" }] },
  { name: "OS reduced transparency", prefs: {}, calm: true, os: [{ name: "prefers-reduced-transparency", value: "reduce" }] },
];
for (const scene of SCENES) {
  for (const theme of ["dark", "light"]) {
    for (const v of VARIANTS) {
      test(`sweep ${scene} ${theme}, ${v.name}: no console errors, axe 0, calm means calm`, async ({ page }) => {
        const problems = watch(page);
        await prime(page, { theme, ...v.prefs });
        if (v.os) await emulate(page, v.os);
        await boot(page, `?scene=${scene}`);
        await expect(html(page)).toHaveAttribute("data-theme", scene === "light" ? "light" : theme);
        await page.waitForTimeout(700); // layer fades and mount animations settle before contrast is read
        if (v.calm) {
          await expect(page.getByTestId("desktop")).toHaveCSS("filter", "none");
          await expect(page.locator("[data-aura]:visible")).toHaveCount(0);
          expect(await ambientCount(page)).toBe(0);
          expect(await running(page)).toBe(0);
        }
        expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
        expect(problems).toEqual([]);
      });
    }
  }
}
for (const theme of ["dark", "light"]) {
  test(`sweep: higher contrast on, ${theme}, every scene: axe 0`, async ({ page }) => {
    test.slow();
    const problems = watch(page);
    await prime(page, { theme, contrast: "on" });
    for (const scene of SCENES) {
      await boot(page, `?scene=${scene}`);
      await expect(html(page)).toHaveAttribute("data-contrast", "on");
      await page.waitForTimeout(700);
      expect((await new AxeBuilder({ page }).analyze()).violations, scene).toEqual([]);
    }
    expect(problems).toEqual([]);
  });
}

// Reaches a control with Tab alone, so a control the keyboard cannot get to fails the run.
const tabUntil = async (page: Page, target: Locator) => {
  await expect(target).toBeVisible();
  for (let i = 0; i < 200; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  await expect(target).toBeFocused();
};

for (const mode of ["keyboard", "pointer, both Reduce settings on"]) {
  test(`demo steps 1 to 6, ${mode}`, async ({ page }) => {
    test.slow(); // real step timers and many Tab presses
    const kb = mode === "keyboard";
    const problems = watch(page);
    if (!kb) await prime(page, { motion: "off", transparency: "off" });
    await boot(page); // step 1
    const act = async (target: Locator) => {
      if (kb) {
        await tabUntil(page, target);
        await page.keyboard.press("Enter");
      } else await target.click();
    };
    const ai = page.getByRole("dialog", { name: "Ask MOSAIC" });
    const prompt = ai.getByRole("textbox", { name: "Tell MOSAIC what to do" });
    const aiBtn = (name: string) => ai.getByRole("button", { name, exact: true });
    const openAI = async () => {
      if (kb) await page.keyboard.press("Control+Space");
      else await spine(page).getByRole("button", { name: /^MOSAIC AI/ }).click();
      await expect(prompt).toBeFocused();
    };
    const tell = async (text: string) => {
      if (kb) await tabUntil(page, prompt);
      else await prompt.click();
      await page.keyboard.press("Control+a");
      await page.keyboard.type(text);
      await page.keyboard.press("Enter");
    };
    const spaces = page.getByRole("dialog", { name: "Spaces" });

    // 2. Spaces: restore a saved DevPulse layout.
    await act(spine(page).getByRole("button", { name: "Spaces", exact: true }));
    await act(spaces.getByRole("group", { name: "Saved layouts" }).getByRole("button", { name: /Friday standup/ }));
    await act(spaces.getByRole("button", { name: "Restore this layout" }));
    await expect(spaces).toHaveCount(0);
    // The closing layer returns focus a frame later; a key pressed from body is not heard.
    if (kb) await expect(spine(page).locator(":focus")).toHaveCount(1);

    // 3. Prepare DevPulse, approve, then ask what is failing.
    await openAI();
    await tell("Prepare my DevPulse workspace");
    await act(aiBtn("Approve and run 4 steps"));
    await expect(ai).toContainText("Finished at 14:20");
    await tell("what is failing?");
    await expect(ai.getByRole("log", { name: "Conversation with MOSAIC" })).toContainText("From pulse.ts, pulse.test.ts · Terminal: npm test");
    await page.keyboard.press("Escape");
    await expect(ai).toHaveCount(0);
    if (kb) await expect(spine(page).locator(":focus")).toHaveCount(1); // focus returns to the Spine button that opened it

    // 4. Search: where the file is and why it matched.
    const sdialog = page.getByRole("dialog", { name: "Universal search" });
    const sfield = page.getByRole("textbox", { name: "Search files, apps, notes, screenshots and workspaces" });
    if (kb) await page.keyboard.press("Control+k");
    else await spine(page).getByRole("button", { name: /^Search/ }).click();
    await expect(sfield).toBeFocused();
    await page.keyboard.type("pulse.test.ts");
    await act(sdialog.getByRole("button", { name: /pulse\.test\.ts/ }).first());
    const preview = sdialog.getByRole("region", { name: "Preview" });
    await expect(preview.locator("dt:text-is('Source') + dd")).toHaveText("~/Projects/devpulse/tests/pulse.test.ts");
    await expect(preview.locator("dt:text-is('Why') + dd")).not.toBeEmpty();
    await page.keyboard.press("Escape");
    await expect(sdialog).toHaveCount(0);
    if (kb) await expect(spine(page).locator(":focus")).toHaveCount(1); // focus returns to the Spine button that opened it

    // 5. Organise Downloads: review, approve.
    await openAI();
    await tell("organize my downloads");
    await act(aiBtn("Review details"));
    await expect(ai.locator("dl")).toContainText("4 files move. None are deleted or overwritten.");
    await act(aiBtn("Approve 4 moves"));
    await expect(ai).toContainText("4 files moved");

    // 6. Undo one move from Action History.
    await act(aiBtn("Open Action History"));
    const history = page.getByTestId("win-ledger");
    const entry = history.getByRole("group", { name: "Actions" }).getByRole("button", { name: /login-flow-v3\.png/ });
    await act(entry);
    await act(history.getByRole("button", { name: "Undo this action" }));
    await act(history.getByRole("button", { name: "Confirm undo" }));
    await expect(entry).toContainText("Undone");
    expect(problems).toEqual([]);
  });
}

test("higher contrast, dark: a hovered control on an inactive tab uses the full text colour", async ({ page }) => {
  await prime(page, { contrast: "on" });
  await boot(page);
  const tab = page.locator('[class*="tab"][data-active="false"]').first();
  await tab.locator("button").last().hover();
  const [c, tx] = await tab.locator("button").last().evaluate((e) => [getComputedStyle(e).color, getComputedStyle(document.documentElement).getPropertyValue("--tx")]);
  const probe = await page.evaluate((v) => { const d = document.createElement("i"); d.style.color = v; document.body.append(d); const r = getComputedStyle(d).color; d.remove(); return r; }, tx.trim());
  expect(c).toBe(probe);
});

test("AI off stored: reload hydrates with no console error", async ({ page }) => {
  const problems = watch(page);
  await prime(page, { ai: "off" });
  await boot(page);
  await page.reload();
  await expect(page.getByText("AI is off · search still works")).toBeVisible();
  expect(problems).toEqual([]);
});

for (const scene of ["safe", "settings", "light"]) {
  test(`screenshot ${scene}, motion off, for the by-eye comparison`, async ({ page }) => {
    await prime(page, { motion: "off" });
    await boot(page, `?scene=${scene}`);
    await page.waitForTimeout(500);
    await page.screenshot({ path: `test-results/2c-${scene}.png` });
  });
}

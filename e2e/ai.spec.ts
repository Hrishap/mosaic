import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

type Hooks = {
  __project: { getState(): { setFixed(v: boolean): void } };
  __shell: { getState(): { openMenu(m: object): void; open(app: string): void; sets: unknown } };
  __history: { getState(): { entries: unknown[] } };
  __scheduler: { manual(): void; step(ms: number): void };
};

const boot = async (page: Page, scene = "") => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/${scene}`);
  await page.waitForFunction(() => "__scheduler" in window);
  await page.evaluate(() => (window as unknown as Hooks).__scheduler.manual());
};
const step = (page: Page, ms: number) => page.evaluate((n) => (window as unknown as Hooks).__scheduler.step(n), ms);
const entries = (page: Page) => page.evaluate(() => (window as unknown as Hooks).__history.getState().entries.length);
const sets = (page: Page) => page.evaluate(() => JSON.stringify((window as unknown as Hooks).__shell.getState().sets));
const dialog = (page: Page) => page.getByRole("dialog", { name: "Ask MOSAIC" });
const field = (page: Page) => dialog(page).getByRole("textbox", { name: "Tell MOSAIC what to do" });
const button = (page: Page, name: string | RegExp) => dialog(page).getByRole("button", { name, exact: typeof name === "string" });
const above = (page: Page) => dialog(page).getByRole("list", { name: "Reading and opening" }).getByRole("listitem");
const below = (page: Page) => dialog(page).getByRole("list", { name: "Changes below your approval" }).getByRole("listitem");
const log = (page: Page) => dialog(page).getByRole("log", { name: "Conversation with MOSAIC" });
const spine = (page: Page) => page.getByRole("navigation", { name: "Spine" });
const ask = async (page: Page, text: string) => {
  await field(page).fill(text);
  await field(page).press("Enter");
  await step(page, 1200);
};
const openAI = async (page: Page) => {
  await spine(page).getByRole("button", { name: "MOSAIC AI · Ctrl Space" }).focus();
  await page.keyboard.press("Control+Space");
  await expect(field(page)).toBeFocused();
};
const downloads = async (page: Page) => {
  await page.evaluate(() => (window as unknown as Hooks).__shell.getState().open("files"));
  const files = page.getByTestId("win-files");
  await files.getByRole("button", { name: /^Downloads/ }).first().click();
  return files;
};

test("?scene=command: a plan waits at the approval line and nothing changes", async ({ page }) => {
  await boot(page, "?scene=command");
  await expect(field(page)).toHaveValue("Prepare my DevPulse workspace");
  await expect(above(page)).toHaveCount(2);
  await expect(below(page)).toHaveCount(2);
  for (const li of await above(page).all()) await expect(li).toContainText("Read only");
  for (const li of await below(page).all()) await expect(li).toContainText("Needs approval");
  await expect(below(page).nth(1)).toContainText("Cannot be undone.");
  const gate = (await dialog(page).getByText("Your approval", { exact: true }).boundingBox())!;
  expect((await above(page).last().boundingBox())!.y).toBeLessThan(gate.y);
  expect((await below(page).first().boundingBox())!.y).toBeGreaterThan(gate.y);
  await expect(dialog(page)).toContainText("Changes below this line");
  await expect(dialog(page)).toContainText("Nothing leaves this computer");
  await expect(dialog(page)).toContainText("Simulated: scripted answers, no model is running.");
  await expect(button(page, "Approve and run 4 steps")).toBeVisible();
  await expect(dialog(page).getByTestId("panel")).toHaveCSS("width", "880px");
  expect((await dialog(page).getByTestId("panel").boundingBox())!.height).toBeLessThanOrEqual(812);
  const before = [await sets(page), await entries(page)];
  await step(page, 60000);
  expect([await sets(page), await entries(page)]).toEqual(before);

  await button(page, "Review details").click();
  await expect(dialog(page)).toContainText("Leaves this device");
  await button(page, "Edit steps").click();
  await button(page, "Included step 1").click();
  await button(page, "Included step 3").click();
  const review = dialog(page).locator("dl");
  await expect(review).not.toContainText("Read the workspace snapshot");
  await expect(review).not.toContainText("Layout can be restored.");
  await expect(review).toContainText("A test run cannot be undone.");
  for (const n of [2, 4]) await button(page, `Included step ${n}`).click();
  await expect(review).toContainText("Nothing to undo.");
  await expect(button(page, "Nothing selected")).toBeDisabled();
  await button(page, "Cancel").focus();
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toContainText("Cancelled. Nothing was changed.");
  await expect(field(page)).toBeFocused();
});

test("organize by keyboard: skip a move, approve the rest, undo them", async ({ page }) => {
  await boot(page);
  const had = await entries(page);
  await openAI(page);
  await page.keyboard.type("organize my downloads");
  await page.keyboard.press("Enter");
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toBeDisabled();
  await expect(button(page, "Send · Enter")).toBeDisabled();
  await step(page, 1200);
  await expect(log(page)).toContainText("From Files: ~/Downloads");
  await button(page, "Included step 3").focus();
  await page.keyboard.press("Enter");
  await expect(below(page).nth(2)).toContainText("Skipped");
  await button(page, "Approve 3 moves").focus();
  await page.keyboard.press("Enter");
  await expect(button(page, "Stop")).toBeFocused();
  await expect(field(page)).toBeDisabled();
  await expect(dialog(page).getByRole("progressbar", { name: "Plan progress" })).toBeVisible();
  await expect(dialog(page)).toContainText("Approved");
  await step(page, 700 * 3);
  await expect(dialog(page)).toContainText("3 files moved");
  await expect(dialog(page)).toContainText("Approved by you");
  await expect(button(page, "Undo 3 moves")).toBeFocused();
  expect(await entries(page)).toBe(had + 3);
  await button(page, "Back to desktop").click();
  const files = await downloads(page);
  await expect(files.getByRole("option", { name: /invoice-oct-2026\.pdf/ })).toBeVisible();
  for (const gone of [/login-flow-v3\.png/, /pulse-api-notes\.md/, /standup-recording\.webm/]) await expect(files.getByRole("option", { name: gone })).toHaveCount(0);
  await openAI(page);
  await button(page, "Undo 3 moves").focus();
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toContainText("The files are back in Downloads.");
  await expect(button(page, /^Undo/)).toHaveCount(0);
  await expect(button(page, "Open Action History")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByTestId("win-ledger")).toBeVisible();
  await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest("[data-testid=win-ledger]"))).toBe(true);
  await expect(files.getByRole("option", { name: /login-flow-v3\.png/ })).toBeVisible();
});

test("held Enter on Approve records one run and stops nothing", async ({ page }) => {
  await boot(page);
  const had = await entries(page);
  await openAI(page);
  await ask(page, "organize my downloads");
  await button(page, "Approve 4 moves").focus();
  for (let i = 0; i < 4; i++) await page.keyboard.down("Enter");
  await expect(button(page, "Stop")).toBeFocused();
  await step(page, 700 * 4);
  for (let i = 0; i < 3; i++) await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(dialog(page)).toContainText("4 files moved");
  await expect(button(page, "Undo 4 moves")).toBeFocused();
  await step(page, 60000);
  expect(await entries(page)).toBe(had + 4);
  await ask(page, "organize my downloads");
  await expect(log(page)).toContainText("Downloads has none of those four files any more, so there is nothing to move.");
});

test("Esc mid-run stops; reopening shows what ran and what did not", async ({ page }) => {
  await boot(page, "?scene=command");
  const had = await entries(page);
  await button(page, "Approve and run 4 steps").click();
  await step(page, 700);
  await step(page, 700);
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  await step(page, 60000);
  await openAI(page);
  await expect(dialog(page)).toContainText("Stopped part way");
  await expect(dialog(page)).toContainText("Stopped after 2 of 4 steps");
  await expect(dialog(page)).toContainText("Code was opened. No file or layout changed and no test ran.");
  await expect(above(page).nth(1)).toContainText("Done");
  for (const li of await below(page).all()) await expect(li).toContainText("Not run");
  await expect(button(page, /^Undo/)).toHaveCount(0);
  expect(await entries(page)).toBe(had);
  await button(page, "Dismiss").focus();
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toContainText("Dismissed. Code was opened; nothing else was changed.");
  await expect(field(page)).toBeFocused();
});

test("questions: sources, hidden chips, nothing to fix, suggestions", async ({ page }) => {
  await boot(page);
  await openAI(page);
  await button(page, /^Start an Agent Room for DevPulse/).click();
  await expect(page.getByTestId("win-room").getByRole("heading", { name: "New Agent Room" })).toBeVisible();
  await page.getByTestId("win-room").getByRole("button", { name: "Cancel" }).click();
  await openAI(page);
  await ask(page, "what is failing?");
  await expect(log(page)).toContainText("From pulse.ts, pulse.test.ts · Terminal: npm test");
  const chip = dialog(page).getByRole("group", { name: "What MOSAIC can see" }).getByRole("button", { name: /^Code/ });
  await expect(chip).toHaveAttribute("aria-pressed", "true");
  await expect(chip).toContainText("Included");
  await chip.click();
  await expect(chip).toHaveAttribute("aria-pressed", "false");
  await expect(chip).toContainText("Hidden");
  await ask(page, "what is failing?");
  await expect(log(page)).toContainText("I cannot see Code right now because it is hidden on the left.");
  await button(page, "Make a plan to fix it").click();
  await step(page, 1200);
  await expect(below(page)).toHaveCount(0);
  await chip.click();
  await button(page, "Make a plan to fix it").focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest("[role=dialog]"))).toBe(true);
  await step(page, 1200);
  await expect(dialog(page)).toContainText("Update the test to the v2 path");
  await button(page, "Cancel").click();
  await page.evaluate(() => (window as unknown as Hooks).__project.getState().setFixed(true));
  await ask(page, "fix the failing test");
  await expect(log(page)).toContainText("pulse.test.ts already expects the /v2 path.");
  await field(page).fill("find the login screenshot");
  await field(page).press("Enter");
  await expect(page.getByRole("dialog", { name: "Universal search" })).toBeVisible();
});

test("a suggestion keeps focus inside, and the screenshot one opens Search", async ({ page }) => {
  await boot(page);
  await openAI(page);
  await button(page, /^Organize my Downloads folder/).focus();
  await page.keyboard.press("Enter");
  await expect(field(page)).toBeFocused();
  await step(page, 1200);
  await expect(below(page)).toHaveCount(4);
  await button(page, "Cancel").click();
  await button(page, /^Find the login screen screenshot/).click();
  await expect(page.getByRole("dialog", { name: "Universal search" })).toBeVisible();
});

test("entry points: Spine, desktop menu, hint; Ctrl Space toggles; Terminal keeps it", async ({ page }) => {
  await boot(page);
  await page.getByRole("textbox", { name: "Terminal command" }).focus();
  await page.keyboard.press("Control+Space");
  await expect(dialog(page)).toHaveCount(0);
  const title = page.getByTestId("win-code").getByRole("button", { name: /window: use Alt/ });
  await title.focus();
  await page.keyboard.press("Control+Space");
  await expect(field(page)).toBeFocused();
  await page.keyboard.press("Control+Space");
  await expect(dialog(page)).toHaveCount(0);
  await expect(title).toBeFocused();
  await spine(page).getByRole("button", { name: "MOSAIC AI · Ctrl Space" }).click();
  await expect(field(page)).toBeFocused();
  await button(page, "Close · Esc").click();
  await page.evaluate(() => (window as unknown as Hooks).__shell.getState().openMenu({ kind: "desk", x: 700, y: 380 }));
  await page.getByRole("menuitem", { name: /^Ask MOSAIC AI/ }).click();
  await expect(field(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /Ask MOSAIC$/ }).click();
  await expect(field(page)).toBeFocused();
  await dialog(page).getByRole("button", { name: "Close Ask MOSAIC" }).click({ position: { x: 20, y: 600 } });
  await expect(dialog(page)).toHaveCount(0);
});

for (const theme of ["dark", "light"]) {
  test(`axe: ai panel clean when planned, running, stopped and done (${theme})`, async ({ page }) => {
    test.slow(); // six axe scans
    await boot(page, "?scene=command");
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
    await expect(field(page)).toBeFocused();
    const check = async (name: string) => {
      await page.waitForTimeout(400); // fades would skew contrast
      expect((await new AxeBuilder({ page }).include("[role=dialog]").analyze()).violations).toEqual([]);
      await page.screenshot({ path: `test-results/ai-${theme}-${name}.png` });
    };
    await check("planned");
    await button(page, "Review details").click();
    await button(page, "Included step 3").click();
    await check("review");
    await button(page, "Skipped step 3").click();
    await button(page, "Approve and run 4 steps").click();
    await step(page, 1400);
    await check("running");
    await button(page, "Stop").click();
    await check("stopped");
    await button(page, "Dismiss").click();
    await ask(page, "fix the failing test");
    await button(page, "Approve and run 3 steps").click();
    await step(page, 2100);
    await expect(dialog(page)).toContainText("All 48 tests pass.");
    await check("done");
    await button(page, "Undo the edit").click();
    await ask(page, "what is the meeting?");
    await check("thread");
  });
}

const panel = (page: Page) => dialog(page).getByTestId("panel");
const aura = (page: Page) => page.locator("[data-aura]:visible");
const css = (page: Page, selector: string, prop: string, pseudo?: string) =>
  dialog(page).locator(selector).first().evaluate((el, [p, ps]) => getComputedStyle(el, ps || null).getPropertyValue(p!), [prop, pseudo]);
// Endless animations still playing anywhere in the panel.
const looping = (page: Page) =>
  page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running" && a.effect?.getTiming().iterations === Infinity && !!(a.effect as KeyframeEffect).target?.closest("[role=dialog]")).length);

// The colour actually painted at a point, read back from a 1 px screenshot.
const pixel = async (page: Page, x: number, y: number) => {
  const png = (await page.screenshot({ clip: { x, y, width: 1, height: 1 } })).toString("base64");
  return page.evaluate(async (data) => {
    const img = new Image();
    img.src = `data:image/png;base64,${data}`;
    await img.decode();
    const g = document.createElement("canvas").getContext("2d")!;
    g.drawImage(img, 0, 0);
    return [...g.getImageData(0, 0, 1, 1).data.slice(0, 3)];
  }, png);
};
const MINT = [112, 214, 194];
const contrast = (a: number[], b: number[]) => {
  const [hi, lo] = [a, b]
    .map((c) => c.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)))
    .map(([r, g, bl]) => 0.2126 * r + 0.7152 * g + 0.0722 * bl)
    .sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

const REDUCED = [
  { name: "default" },
  { name: "motion setting", attr: "motion" },
  { name: "transparency setting", attr: "transparency" },
  { name: "OS reduced motion", media: "prefers-reduced-motion" },
  { name: "OS reduced transparency", media: "prefers-reduced-transparency" },
];

for (const mode of REDUCED) {
  test(`ai state effects, every phase (${mode.name})`, async ({ page }) => {
    const calm = mode.name !== "default";
    // emulateMedia has no reduced-transparency option, so both queries go through the protocol.
    if (mode.media) await (await page.context().newCDPSession(page)).send("Emulation.setEmulatedMedia", { features: [{ name: mode.media, value: "reduce" }] });
    await boot(page);
    if (mode.media) expect(await page.evaluate((m) => matchMedia(`(${m}: reduce)`).matches, mode.media)).toBe(true);
    if (mode.attr) await page.evaluate((a) => (document.documentElement.dataset[a] = "off"), mode.attr);
    await openAI(page);
    const desktop = page.getByTestId("desktop");
    const phase = async (ai: string, auras: number, loops: boolean) => {
      await expect(panel(page)).toHaveAttribute("data-ai", ai);
      await expect(aura(page)).toHaveCount(calm ? 0 : auras);
      await expect(desktop).toHaveCSS("filter", calm ? "none" : "blur(24px)");
      if (!calm && loops) await expect.poll(() => looping(page)).toBeGreaterThan(0);
      else await expect.poll(() => looping(page)).toBe(0);
    };
    const edge = () => css(page, "[data-testid=panel] > div", "box-shadow");
    const width = calm ? "2px" : "0px";

    await phase("idle", 0, false);
    await field(page).fill("fix the failing test");
    await field(page).press("Enter");
    await expect(dialog(page)).toContainText("Reading what is included");
    await phase("reading", 1, true);
    expect(await edge()).toContain(`0px 0px 0px ${width} inset`);
    await expect(dialog(page).locator("[data-scan]:visible")).toHaveCount(calm ? 0 : await dialog(page).locator("button[aria-pressed=true][title]").count());

    await step(page, 1200);
    await expect(dialog(page)).toContainText("Your approval");
    await expect(below(page).first()).toContainText("Needs approval");
    await phase("waiting", 1, false);
    expect(await edge()).toContain(`0px 0px 0px ${width} inset`);
    if (!calm) await expect(aura(page)).toHaveCSS("opacity", "0.8");
    expect(await css(page, "[data-gate-line]", "height")).toBe(calm ? "3px" : "5px");
    expect(await css(page, "[data-gate-line]", "filter")).toMatch(calm ? /^none$/ : /^drop-shadow/);

    await button(page, "Approve and run 3 steps").click();
    await step(page, 700);
    await expect(dialog(page)).toContainText("Step 2 of 3");
    await expect(below(page).first()).toContainText("Running");
    await phase("running", 0, true);
    // The finished step's stamp: its name must reach a real @keyframes, or nothing plays.
    const stamp = await above(page).first().getByText("Done", { exact: true }).evaluate((el) => {
      const { animationName: name, animationDuration: time } = getComputedStyle(el);
      const real = [...document.styleSheets].some((sheet) => [...sheet.cssRules].some((r) => r instanceof CSSKeyframesRule && r.name === name));
      return { time, real, name };
    });
    if (mode.attr === "motion" || mode.media === "prefers-reduced-motion") expect(stamp.name).toBe("none");
    else expect(stamp).toMatchObject({ real: true, time: calm ? "0.15s" : "0.24s" });
    const running = "li[data-state=Running]";
    expect(await css(page, running, "box-shadow", "::before")).toContain(`0px 0px 0px ${width} inset`);
    // Painted, not just styled: both ends of the row, the number block included.
    const box = (await dialog(page).locator(running).boundingBox())!;
    for (const x of [box.x + 1, box.x + box.width - 2]) {
      const edgeAt = () => pixel(page, x, box.y + box.height / 2);
      if (calm) await expect.poll(edgeAt).toEqual(MINT);
      else expect(await edgeAt()).not.toEqual(MINT);
    }
    expect(await css(page, running, "content", "::after")).toBe(calm ? "none" : '""');
    expect(await css(page, `${running} > span`, "content", "::after")).toBe(calm ? "none" : '""');

    await step(page, 1400);
    await expect(dialog(page)).toContainText("Finished at 14:20");
    await expect(dialog(page)).toContainText("pulse.test.ts updated");
    await phase("done", 0, false);
    const bar = await css(page, "[data-tone=done]", "box-shadow");
    if (calm) expect(bar).toMatch(/0px 0px 0px 2px inset$/);
    else expect(bar).toMatch(/4px 0px 0px 0px inset, .*0px 0px 18px 0px$/);

    await ask(page, "organize my downloads");
    await button(page, "Approve 4 moves").click();
    await step(page, 700);
    await button(page, "Stop").click();
    await expect(dialog(page)).toContainText("Stopped part way");
    await phase("idle", 0, false);
    expect(await css(page, "[data-tone=stopped]", "box-shadow")).toBe("none");
  });
}

test("a run with a failed step does not glow", async ({ page }) => {
  await boot(page);
  await openAI(page);
  await ask(page, "fix the failing test");
  await page.evaluate(() => (window as unknown as Hooks).__project.getState().setFixed(true));
  await button(page, "Approve and run 3 steps").click();
  await step(page, 2100);
  await expect(below(page).first()).toContainText("Failed");
  await expect(panel(page)).toHaveAttribute("data-ai", "idle");
  await expect(aura(page)).toHaveCount(0);
  expect(await css(page, "[data-tone=done]", "box-shadow")).toMatch(/4px 0px 0px 0px inset$/);
});

for (const theme of ["dark", "light"]) {
  test(`running digit keeps 4.5:1 at the brightest point of the light (${theme})`, async ({ page }) => {
    await boot(page);
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
    await openAI(page);
    await ask(page, "fix the failing test");
    await button(page, "Approve and run 3 steps").click();
    await step(page, 700);
    await expect(below(page).first()).toContainText("Running");
    await page.waitForTimeout(400); // the layer fade would skew the pixel
    const row = dialog(page).locator("li[data-state=Running]");
    const num = row.locator("> span").first();
    // Freeze the flow and the sweep with both bright middles at the number block.
    await row.evaluate((li) => {
      const w = li.getBoundingClientRect().width * 0.38;
      for (const a of li.getAnimations({ subtree: true })) {
        const { target, pseudoElement } = a.effect as KeyframeEffect;
        if (pseudoElement !== "::after") continue;
        a.pause();
        a.currentTime = target === li ? (1300 * ((23 - 46 - w / 2) / w + 1)) / 3.6 : 500;
      }
    });
    const ink = (await num.evaluate((el) => getComputedStyle(el).color)).match(/\d+/g)!.slice(0, 3).map(Number);
    await num.evaluate((el) => ((el as HTMLElement).style.color = "transparent"));
    const box = (await num.boundingBox())!;
    const behind = await pixel(page, box.x + box.width / 2, box.y + box.height / 2);
    const ratio = contrast(ink, behind);
    console.log(`${theme}: digit ${ink} on ${behind} = ${ratio.toFixed(2)}:1`);
    expect(ratio).toBeGreaterThanOrEqual(4.5);
  });
}

test("a refused undo stops the glow", async ({ page }) => {
  await boot(page);
  await openAI(page);
  await ask(page, "organize my downloads");
  await button(page, "Approve 4 moves").click();
  await step(page, 700 * 4);
  await expect(panel(page)).toHaveAttribute("data-ai", "done");
  await button(page, "Back to desktop").click();
  // Renaming a moved file makes its undo refuse.
  const files = await downloads(page);
  await files.getByRole("button", { name: /devpulse \/ design/ }).click();
  await files.getByRole("option", { name: /login-flow-v3\.png/ }).click();
  await files.getByRole("button", { name: "Rename" }).click();
  await files.getByRole("textbox", { name: /New name for/ }).fill("renamed.png");
  await page.keyboard.press("Enter");
  await openAI(page);
  await button(page, "Undo 4 moves").click();
  await expect(dialog(page)).toContainText("Not undone:");
  await expect(panel(page)).toHaveAttribute("data-ai", "idle");
  expect(await css(page, "[data-tone=done]", "box-shadow")).toMatch(/4px 0px 0px 0px inset$/);
});

// ---- Sending a window to MOSAIC AI. ----
const termTitle = (page: Page) => page.getByTestId("win-term").getByRole("button", { name: /window: use Alt/ });
const dropGroup = (page: Page) => page.getByRole("group", { name: "Drop Terminal on a target: move it, or ask MOSAIC AI" });
const aiTarget = (page: Page) => dropGroup(page).locator('[data-drop="ai"]');
const chipsOn = (page: Page) => dialog(page).getByRole("group", { name: "What MOSAIC can see" }).locator('button[aria-pressed="true"]');
async function dragToAI(page: Page) {
  const from = (await termTitle(page).boundingBox())!;
  await page.mouse.move(from.x + 20, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 20, from.y + 60, { steps: 3 });
  const to = (await aiTarget(page).boundingBox())!;
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 5 });
  await expect(aiTarget(page)).toHaveAttribute("data-over", "true");
}

for (const [w, h] of [[1440, 900], [1800, 1125]] as const) {
  test(`send: dragging a tab onto the MOSAIC AI target includes only that window at ${w}x${h}`, async ({ page }) => {
    await boot(page);
    await page.setViewportSize({ width: w, height: h });
    await expect.poll(async () => (await spine(page).boundingBox())!.width).toBeCloseTo(68 * (w / 1440), 0);
    const before = [await sets(page), await entries(page)];
    const frame = (await page.getByTestId("win-term").boundingBox())!;
    await dragToAI(page);
    await expect(aiTarget(page)).toContainText("Ask MOSAIC AI about it");
    await expect(aiTarget(page)).toContainText("Included as read-only context");
    const box = (await aiTarget(page).boundingBox())!;
    expect([box.width, box.height].map(Math.round)).toEqual([236, 64].map((n) => Math.round(n * (w / 1440))));
    await page.mouse.up();
    await expect(field(page)).toBeFocused();
    await expect(chipsOn(page)).toHaveCount(1);
    await expect(chipsOn(page)).toContainText("Terminal");
    await ask(page, "fix the failing test");
    await expect(log(page)).toContainText("I cannot see Code because only Terminal was included when you sent it here.");
    await expect(log(page)).not.toContainText("You hid");
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toHaveCount(0);
    await expect.poll(() => page.getByTestId("win-term").boundingBox()).toEqual(frame);
    expect(await entries(page)).toBe(before[1]);
    await openAI(page);
    await expect(chipsOn(page)).toHaveCount(3);
  });
}

test("send: the window menu does the same by keyboard, and Esc returns to where the menu was opened", async ({ page }) => {
  await boot(page);
  const frame = (await page.getByTestId("win-term").boundingBox())!;
  await termTitle(page).focus();
  await page.keyboard.press("Shift+F10");
  const item = page.getByRole("menuitem", { name: "Ask MOSAIC AI about Terminal" });
  for (let i = 0; i < 8 && !(await item.evaluate((n) => n === document.activeElement)); i++) await page.keyboard.press("ArrowDown");
  await expect(item).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(field(page)).toBeFocused();
  await expect(chipsOn(page)).toHaveCount(1);
  await expect(chipsOn(page)).toContainText("Terminal");
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  await expect(termTitle(page)).toBeFocused();
  expect(await page.getByTestId("win-term").boundingBox()).toEqual(frame);
});

test("send: a waiting plan cannot be approved once its source is left out", async ({ page }) => {
  await boot(page, "?scene=command");
  const before = await entries(page);
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  await termTitle(page).focus();
  await page.keyboard.press("Shift+F10");
  await page.getByRole("menuitem", { name: "Ask MOSAIC AI about Terminal" }).click();
  await button(page, "Approve and run 4 steps").click();
  await expect(log(page)).toContainText("only Terminal was included when you sent it here");
  await step(page, 5000);
  for (const li of await above(page).all()) await expect(li).toContainText("Read only");
  for (const li of await below(page).all()) await expect(li).toContainText("Needs approval");
  await expect(button(page, "Approve and run 4 steps")).toBeVisible();
  expect(await entries(page)).toBe(before);
});

test("send: Esc mid-drag over the MOSAIC AI target opens nothing", async ({ page }) => {
  await boot(page);
  const frame = (await page.getByTestId("win-term").boundingBox())!;
  await dragToAI(page);
  await page.keyboard.press("Escape");
  await expect(dropGroup(page)).toHaveCount(0);
  await page.mouse.up();
  await expect(dialog(page)).toHaveCount(0);
  await expect.poll(() => page.getByTestId("win-term").boundingBox()).toEqual(frame);
});

for (const theme of ["dark", "light"]) {
  test(`axe: clean with the MOSAIC AI target under the pointer (${theme})`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await boot(page);
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
    await dragToAI(page);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await page.screenshot({ path: `test-results/send-${theme}.png` });
    await page.keyboard.press("Escape");
    await page.mouse.up();
  });
}

test("the prepare suggestion drops 'failing' once the fix is applied", async ({ page }) => {
  await boot(page);
  await page.evaluate(() => (window as unknown as Hooks).__project.getState().setFixed(true));
  await openAI(page);
  await expect(button(page, /^Prepare my DevPulse workspace/)).toContainText("Open the test, apply the Build layout, run tests");
});

test("a long thread keeps the panel inside 812 px with the field and actions in view", async ({ page }) => {
  await boot(page);
  await openAI(page);
  for (let i = 0; i < 8; i++) await ask(page, "what is failing?");
  expect((await dialog(page).getByTestId("panel").boundingBox())!.height).toBeLessThanOrEqual(812);
  await expect(field(page)).toBeInViewport();
});

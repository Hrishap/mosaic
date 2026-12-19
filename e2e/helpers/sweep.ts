import { expect, type Page } from "@playwright/test";

const KEY = "mosaic.system.v1";

// Opens a scene with reduced motion and transparency in the given theme.
export async function openReduced(page: Page, scene: string, theme: "dark" | "light") {
  await page.addInitScript(
    ([k, v]) => localStorage.setItem(k, v),
    [KEY, JSON.stringify({ v: 1, theme, motion: "off", transparency: "off", scale: 100 })],
  );
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/?scene=${scene}`);
  await page.waitForFunction(() => "__shell" in window);
  // The "light" scene forces light; override so every scene is checked in both themes.
  await page.evaluate((t) => (window as unknown as { __shell: { setState(s: object): void } }).__shell.setState({ themeOverride: t }), theme);
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
  // Committed and settled: the Spine, a dialog, or a startup/sign-in screen is on screen, then two frames.
  await expect(
    page.locator('nav[aria-label=Spine], [role=dialog], [role=alertdialog], [data-testid^="session-"]:not([data-testid=session-gate])').first(),
  ).toBeVisible();
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
}

// Collects console errors and uncaught page errors.
export function trackProblems(page: Page): string[] {
  const problems: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") problems.push(m.text());
  });
  page.on("pageerror", (e) => problems.push(e.message));
  return problems;
}

// Names of running animations that never end (Reduce motion must leave none).
export function infiniteAnimations(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    document
      .getAnimations()
      .filter((a) => a.playState === "running" && a.effect?.getComputedTiming().iterations === Infinity)
      .map((a) => {
        const t = (a.effect as KeyframeEffect | null)?.target as Element | null;
        return `${(a as CSSAnimation).animationName ?? a.id ?? "anim"} on ${t?.tagName.toLowerCase()}.${String(t?.getAttribute("class") ?? "").split(" ")[0]}`;
      }),
  );
}

// Hints for elements (and ::before/::after) whose backdrop-filter or filter blurs (Reduce transparency must leave none).
export function blurred(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    for (const el of Array.from(document.querySelectorAll("*"))) {
      for (const pseudo of [null, "::before", "::after"]) {
        const cs = getComputedStyle(el, pseudo);
        if (`${cs.backdropFilter} ${cs.filter}`.includes("blur(")) {
          const id = el.getAttribute("data-testid");
          out.push(`${el.tagName.toLowerCase()}${id ? `[data-testid=${id}]` : `.${String(el.getAttribute("class") ?? "").split(" ")[0]}`}${pseudo ?? ""}`);
        }
      }
    }
    return out;
  });
}

// Labels of visible interactive elements that show no focus ring when focused from the keyboard.
// Excluded: disabled, inert/aria-hidden ancestors, zero-size, visibility:hidden, fully off-screen. Capped at 200.
export async function unringed(page: Page): Promise<string[]> {
  await page.keyboard.press("Tab"); // keyboard mode, so .focus() matches :focus-visible
  return page.evaluate(() => {
    const sel = 'button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])';
    const els = Array.from(document.querySelectorAll<HTMLElement>(sel)).filter((el) => {
      const r = el.getBoundingClientRect();
      return (
        !(el as HTMLButtonElement).disabled &&
        !el.closest('[inert], [aria-hidden="true"]') &&
        r.width > 0 && r.height > 0 &&
        r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight &&
        el.checkVisibility({ visibilityProperty: true })
      );
    }).slice(0, 200);
    const out: string[] = [];
    for (const el of els) {
      el.focus();
      if (document.activeElement !== el) continue; // detached or refused focus
      const s = getComputedStyle(el);
      // outline-style:auto is the browser's own focus ring, so it counts as a ring.
      if (s.outlineStyle !== "auto" && (s.outlineStyle === "none" || parseFloat(s.outlineWidth) < 2) && s.boxShadow === "none") {
        const id = el.getAttribute("data-testid");
        const name = el.getAttribute("aria-label") ?? el.textContent?.trim().slice(0, 30) ?? "";
        out.push(`${el.tagName.toLowerCase()}${id ? `[data-testid=${id}]` : `.${String(el.getAttribute("class") ?? "").split(" ")[0]}`} "${name}"`);
      }
    }
    return out;
  });
}

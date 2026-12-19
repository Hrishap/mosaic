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
// Excluded: disabled, inert/aria-hidden ancestors, zero-size, visibility:hidden, fully off-screen.
// Ring rule: compare rest (blurred) and focused styles. A ring is an outline that is newly drawn or changed, not none,
// >= 2px, visible (alpha > 0, not the element's own background colour), OR a box-shadow that differs from the rest one.
// Failures also include "(not focusable)" and a TRUNCATED sentinel when over the cap, so nothing is skipped silently.
export async function unringed(page: Page): Promise<string[]> {
  await page.keyboard.press("Tab"); // keyboard mode, so .focus() matches :focus-visible
  return page.evaluate(() => {
    const CAP = 600;
    const sel = 'button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])';
    const all = Array.from(document.querySelectorAll<HTMLElement>(sel)).filter((el) => {
      const r = el.getBoundingClientRect();
      return (
        !(el as HTMLButtonElement).disabled &&
        !el.closest('[inert], [aria-hidden="true"]') &&
        r.width > 0 && r.height > 0 &&
        r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight &&
        el.checkVisibility({ visibilityProperty: true })
      );
    });
    const els = all.slice(0, CAP);
    const out: string[] = all.length > CAP ? [`TRUNCATED: ${all.length - CAP} elements`] : [];
    const outline = (s: CSSStyleDeclaration) => `${s.outlineStyle} ${s.outlineWidth} ${s.outlineColor} ${s.outlineOffset}`;
    const nums = (v: string) => v.match(/-?[\d.]+/g)?.map(Number) ?? [];
    // First ancestor-or-self background with alpha > 0 (html as the fallback).
    const surface = (from: Element | null) => {
      for (let e = from; e; e = e.parentElement) {
        const c = nums(getComputedStyle(e).backgroundColor);
        if (c.length < 4 || c[3] > 0) return c;
      }
      return nums(getComputedStyle(document.documentElement).backgroundColor);
    };
    // Outline inside the border box (offset < 0) sits on the element's own surface; outside, on its parent's.
    const seen = (el: HTMLElement, s: CSSStyleDeclaration) => {
      if (s.outlineStyle === "none" || parseFloat(s.outlineWidth) < 2) return false;
      const c = nums(s.outlineColor);
      const alpha = c.length > 3 ? c[3] : 1;
      if (alpha === 0) return false;
      const bg = parseFloat(s.outlineOffset) < 0 ? surface(el) : surface(el.parentElement);
      return !(alpha === 1 && (bg.length < 4 || bg[3] === 1) && c.slice(0, 3).join() === bg.slice(0, 3).join());
    };
    for (const el of els) {
      const id = el.getAttribute("data-testid");
      const name = el.getAttribute("aria-label") ?? el.textContent?.trim().slice(0, 30) ?? "";
      const label = `${el.tagName.toLowerCase()}${id ? `[data-testid=${id}]` : `.${String(el.getAttribute("class") ?? "").split(" ")[0]}`} "${name}"`;
      if (!el.isConnected) continue; // removed by an earlier focus
      (document.activeElement as HTMLElement | null)?.blur();
      const restOutline = outline(getComputedStyle(el));
      const restShadow = getComputedStyle(el).boxShadow;
      el.focus(); // sync style reads are safe: Reduce motion sets transition:none !important (tokens.css)
      if (document.activeElement !== el) {
        if (el.isConnected) out.push(`${label} (not focusable)`);
        continue;
      }
      const s = getComputedStyle(el);
      const ring = (outline(s) !== restOutline && seen(el, s)) || (s.boxShadow !== "none" && s.boxShadow !== restShadow);
      if (!ring) out.push(label);
    }
    return out;
  });
}

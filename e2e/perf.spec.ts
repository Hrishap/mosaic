import { test } from "@playwright/test";
import { gzipSync } from "node:zlib";

// Not part of the normal run. Needs a production build served statically:
//   npm run build; python -m http.server 3200 -d out; PERF=1 PERF_URL=http://localhost:3200 npx playwright test e2e/perf.spec.ts
test.skip(!process.env.PERF, "set PERF=1 to measure");
test.use({ viewport: { width: 1440, height: 900 } });

test("perf: first load", async ({ page }) => {
  let raw = 0;
  let gz = 0;
  let chunks = 0;
  page.on("response", async (r) => {
    if (!r.url().endsWith(".js")) return;
    const b = await r.body().catch(() => null);
    if (!b) return;
    raw += b.length;
    gz += gzipSync(b).length;
    chunks++;
  });
  await page.addInitScript(() => {
    (window as unknown as { __long: number[] }).__long = [];
    new PerformanceObserver((l) => l.getEntries().forEach((e) => (window as unknown as { __long: number[] }).__long.push(e.duration))).observe({ type: "longtask", buffered: true });
  });
  await page.goto(`${process.env.PERF_URL ?? "http://localhost:3200"}/`);
  await page.locator("nav[aria-label=Spine]").waitFor();
  await page.waitForTimeout(3000);
  const m = await page.evaluate(() => {
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming;
    const long = (window as unknown as { __long: number[] }).__long;
    const slow = document
      .getAnimations()
      .flatMap((a) => {
        const el = (a.effect as KeyframeEffect | null)?.target as HTMLElement | null;
        const props = new Set<string>();
        (a.effect as KeyframeEffect | null)?.getKeyframes().forEach((k) => Object.keys(k).forEach((p) => props.add(p)));
        const bad = [...props].filter((p) => !["offset", "easing", "composite", "computedOffset", "opacity", "transform", "rotate", "scale", "translate"].includes(p));
        return bad.length ? [`${el?.className ?? "?"}: ${bad.join(",")}`] : [];
      });
    return { dcl: Math.round(nav.domContentLoadedEventEnd), load: Math.round(nav.loadEventEnd), longTasks: long.length, longMs: Math.round(long.reduce((a, b) => a + b, 0)), nonComposite: slow };
  });
  console.log("PERF " + JSON.stringify({ jsChunks: chunks, jsRawKB: Math.round(raw / 1024), jsGzipKB: Math.round(gz / 1024), ...m }));
});

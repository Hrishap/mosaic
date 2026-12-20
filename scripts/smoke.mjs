// Fresh-browser smoke test: node scripts/smoke.mjs <url>. Without a url it serves the local out/ build.
import { chromium } from "@playwright/test";
import { serve } from "./serve.mjs";

const local = process.argv[2] ? null : await serve("out");
const base = (process.argv[2] ?? local.url).replace(/\/$/, "");
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage(); // new context = empty storage
const problems = [];
page.on("console", (m) => m.type() === "error" && problems.push("console: " + m.text()));
page.on("pageerror", (e) => problems.push("pageerror: " + e.message));
page.on("response", (r) => r.status() >= 400 && problems.push(`${r.status()} ${r.url()}`));
page.on("requestfailed", (r) => problems.push("failed: " + r.url()));

await page.goto(base + "/");
await page.locator("nav[aria-label=Spine]").waitFor({ timeout: 15000 });
await page.getByText("Simulated prototype").first().waitFor();
await page.goto(base + "/guide");
await page.getByRole("heading", { name: "Using MOSAIC OS" }).waitFor();
const broken = await page.evaluate(async () => {
  const imgs = [...document.images];
  imgs.forEach((i) => (i.loading = "eager"));
  await Promise.all(imgs.map((i) => (i.complete ? 0 : new Promise((r) => { i.onload = i.onerror = r; }))));
  return { n: imgs.length, bad: imgs.filter((i) => !i.naturalWidth).map((i) => i.src) };
});
if (broken.n === 0) problems.push("guide has no images");
broken.bad.forEach((s) => problems.push("image did not load: " + s));
await browser.close();
local?.server.close();
console.log(problems.length ? "SMOKE FAIL\n" + problems.join("\n") : `SMOKE OK ${base} (desktop reached, guide ${broken.n} images)`);
process.exit(problems.length ? 1 : 0);

// Captures the guide screenshots from the built app (run `npm run build` first; `npm run guide:shots` does both).
import { chromium } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import { serve } from "./serve.mjs";

const SHOTS = [
  ["work", "The desktop: a code editor, browser and terminal open beside the Spine"],
  ["command", "MOSAIC AI showing a plan that waits for approval"],
  ["search", "Search results, each with its source path and why it matched"],
  ["history", "Action History: reversible and final actions"],
  ["safe", "Safe Space: an isolated area with an amber boundary"],
  ["memory", "Personal Memory: sources you chose and what is indexed"],
  ["modes", "Adaptive Modes: a previewed change before it applies"],
  ["store", "Software Center: permissions shown before install"],
  ["hub", "Agent Hub: third-party agents as guests"],
  ["roomdesk", "Agent Rooms: parallel agents on separate worktrees"],
];

const { server, url } = await serve("out");
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" })).newPage();
await page.addInitScript(() => localStorage.setItem("mosaic.system.v1", JSON.stringify({ v: 1, theme: "dark", motion: "off", transparency: "on", scale: 100 })));
await mkdir("public/guide", { recursive: true });
for (const [id] of SHOTS) {
  await page.goto(`${url}/?scene=${id}`);
  await page.locator("nav[aria-label=Spine]").waitFor();
  await page.waitForLoadState("networkidle"); // lazy app windows are separate chunks
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 400)))));
  await page.screenshot({ path: `public/guide/${id}.jpg`, type: "jpeg", quality: 80 });
  console.log("shot", id);
}
await writeFile("public/guide/shots.json", JSON.stringify({ captured: new Date().toISOString().slice(0, 10), size: "1440x900", shots: SHOTS.map(([id, alt]) => ({ id, alt })) }, null, 2) + "\n");
await browser.close();
server.close();

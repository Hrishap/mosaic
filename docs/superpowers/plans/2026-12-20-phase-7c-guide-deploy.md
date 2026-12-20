# Phase 7c Guide and Deploy Implementation Plan

**Goal:** `/guide` shows current screenshots of the built prototype, a deploy note exists, and a smoke script proves a fresh browser reaches the desktop from a URL with no console errors.

**Architecture:** `scripts/guide-shots.mjs` serves the static `out/` build itself, opens ten scenes at 1440 x 900 (Reduce motion on for stable frames), and writes `public/guide/<scene>.jpg` plus `public/guide/shots.json` (capture date and scene list). The guide page imports `shots.json` and renders one figure per entry. `scripts/smoke.mjs <url>` opens the URL in a fresh context. No new dependency (Playwright is already a dev dependency).

**Spec:** `docs/superpowers/specs/2026-12-19-phase-7-release-design.md` (part 7c)

## Constraints
- Screenshots come from the built app, not the design exports. Alt text says what the picture shows; the caption says "simulated".
- Guide wording stays "design prototype with simulated data". No claim that anything is real.
- No secrets, no server. Vercel connection is done by the user; the plan stops at the README note and the post-deploy smoke test.
- Next.js: `npm audit` reports no advisory for next 16.4.6 (2026-12-20); no bump needed. Only a low dev-only `minimatch` finding.

## Tasks
1. `scripts/guide-shots.mjs`, `npm run guide:shots` (build, then capture). Commit generated images.
2. Guide page: "What it looks like" section from `shots.json`, with capture date. e2e: figures have alt text, images load, date shown.
3. `scripts/smoke.mjs`, `npm run smoke -- <url>`: fresh context, no console errors or failed requests, Spine visible on `/`, `/guide` heading and every guide image loads.
4. README deploy note (Vercel: import repo, framework Next.js, output is static export; run smoke against the URL).
5. Checks: lint, typecheck, unit, e2e for guide and desktop, smoke against local `out/`.

## Not done here
Vercel project creation and the public-URL smoke test need the user's account.

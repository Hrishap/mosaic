# Phase 7b Performance and Narrow Screens Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Measure first-load cost and animation cost, make both cheaper without removing any docs/03 effect, and give the narrow-screen page its guide link.

**Architecture:** App window bodies are lazy chunks loaded the first time a window opens (one central change in `src/shell/appBody.tsx`; the window node itself still mounts once and stays). Non-composite animations (`width` transitions on progress fills) become `transform: scaleX`. A small Playwright spec prints the numbers; before and after go in the PR.

**Tech Stack:** Next.js static export (`next/dynamic`, built in), Playwright, Vitest. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-19-phase-7-release-design.md` (part 7b)

## Global Constraints
- Docs/03 effects stay as they are outside Reduce mode. A fix makes an effect cheaper (smaller area, composite property), never removes it.
- One window node per app for the whole session; a lazy body must not remount the window or reset its state when moved, minimised or resized.
- Reduce motion / Reduce transparency behaviour unchanged (the 7a sweep must still pass).
- Narrow page: under 900 px only the explanation and a real link to `/guide`; the "simulated" wording stays.
- Carried into this branch from the working tree (user's choice, 2026-12-20): Guide page at `src/app/guide`, "Guide" link on the desktop, wide-window stage (`stageWidth`). Do not commit `e2e/zz-incomplete.spec.ts` (throwaway).
- No new dependency. Small commits, one per task.

## Review Focus
- Lazy body: opening, minimising, closing and reopening an app keeps its state exactly as before; first paint of a window shows its frame at once, not an empty gap (Task 3).
- Scenes that open many windows at load (`work`, `roomdesk`, `agents`) still reach their final state before the e2e waits (Task 3).
- Progress fills still read as progress with scaleX (origin left) and with Reduce motion on (Task 4).
- Narrow page link is a real `<a>`/`Link`, keyboard reachable, with a focus ring (Task 5).

---

### Task 1: Commit the carried-over work
- [ ] Run `npm run typecheck`, `npx eslint src e2e`, `npm test`.
- [ ] Update the narrow-screen e2e (`800x600 …`) in Task 5, not here; here run only `npx playwright test e2e/desktop.spec.ts -g "guide|2000x900|scene=light|Minimize"`.
- [ ] Commit `src/shell/*`, `src/layers/Layer.module.css`, `src/app/page.tsx`, `src/app/guide`, `e2e/desktop.spec.ts` as `feat: guide page and edge-to-edge stage on wide windows`.

### Task 2: Baseline measurement
**Files:** Create `e2e/perf.spec.ts` (skipped unless `PERF=1`).
- [ ] The spec opens `/` at 1440 × 900 with Reduce off and prints one JSON line: JS bytes loaded before the desktop is interactive (sum of `response.body().length` for `.js` responses, raw and gzip via `zlib`), `DOMContentLoaded` and `load` times, long-task count and total ms in the first 3 s (`PerformanceObserver` `longtask`), and the list of running animations whose animated CSS property is not `opacity`/`transform` (read `document.getAnimations()` → `effect.getKeyframes()`), with the element's class.
- [ ] Run `npm run build`, then `PERF=1 npx playwright test e2e/perf.spec.ts`, and paste the line into the "Baseline" section below. Commit `test: perf baseline spec`.

### Task 3: Lazy app bodies
**Files:** Modify `src/shell/appBody.tsx`; check every importer of `APP_BODY` / `AppBody`.
- [ ] Replace static imports of the heavy app bodies with `next/dynamic(() => import(...), { ssr: false })` (loading component renders nothing; the window frame is already drawn by `Window`). Keep `Swap`, `Changes`, `File`, `Overview`, `Project` static (small, used by workspace windows).
- [ ] `grep -rn "APP_BODY\|AppBody"`; fix any consumer that read a body synchronously.
- [ ] Run the full e2e suite; tests that assert body content right after open already use `expect(...).toBeVisible()` auto-wait, fix only real failures.
- [ ] Rebuild, rerun the perf spec, record numbers. Commit `perf: load app windows on first open`.

### Task 4: Composite-only progress fills
**Files:** `src/apps/store/Store.module.css:142`, `src/layers/Command.module.css:82`, `src/layers/ModeReview.module.css:43` and their components.
- [ ] Each fill is full width with `transform: scaleX(p)`, `transform-origin: left`, `transition: transform …`; the component sets the value instead of `width`. Keep numbers/labels next to the bar so state is not shown by the bar alone.
- [ ] Re-run affected e2e (`store`, `command`, `modes`) and the 7a sweep. Commit `perf: progress fills animate transform, not width`.

### Task 5: Narrow-screen page with the guide link
**Files:** `src/shell/SmallScreen.tsx`, `e2e/desktop.spec.ts` (800x600 test).
- [ ] Replace "The guide arrives in Phase 7." with a `Link` to `/guide` ("Read the guide"). Update the e2e: link visible, href `/guide`, no stage, then the guide page loads at 800 px and is readable (no horizontal scroll).
- [ ] Commit `feat: narrow-screen page links to the guide`.

### Task 6: Blur and glow audit
- [ ] List the 4 `backdrop-filter` / `blur()` sites with the area each covers at 1440 × 900. Where a layer blurs the whole stage while a smaller region would do, shrink it; do not remove it. Record the list and any change in the PR. Commit only if something changed: `perf: blur only where it shows`.

### Task 7: Numbers and wrap-up
- [ ] Rebuild, rerun perf spec, fill "After" below, add a short note to docs/07 performance line. Run lint, typecheck, unit, full e2e. Open PR `phase-7b` with before/after table. Final whole-branch review.

## Baseline
`npm run build`, served from `out/`, 1440 x 900, Reduce off, 3 s idle: **JS 9 chunks, 1203 KB raw, 362 KB gzip; DCL 300 ms, load 703 ms; 2 long tasks, 155 ms; 0 non-composite animations running at load.**

## After
Same method after Tasks 3-5: **JS 12 chunks, 945 KB raw (was 1203), 300 KB gzip (was 362), about 21% less raw and 17% less gzip; 0 non-composite animations at load.** Long-task time at load is 105 to 197 ms across runs against 155 ms before, so it is noise, not a measured gain. The progress-fill change is not measured (fills only animate during installs and plans). Blur audit: one site, the whole-desktop `blur(24px)` behind a layer (docs/03 section 1), unchanged; not measured on an integrated GPU. Full e2e: 1466 pass, 1 skipped (perf spec).

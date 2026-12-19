# Phase 7a Accessibility Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One sweep that opens every scene in dark and light with both Reduce settings on, checks axe, console errors, the Reduce rules and focus rings, and fixes everything it finds.

**Architecture:** `SCENES` in `src/shell/scenes.ts` is the single list of scene ids; export its keys, check them against docs/04 in a unit test, and drive one parameterized Playwright spec from them. Findings are fixed at the source component or token, never by silencing a rule.

**Tech Stack:** Next.js static export, Playwright, `@axe-core/playwright`, Vitest. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-19-phase-7-release-design.md` (part 7a)

## Global Constraints
- Reduce settings live on `<html data-motion="off">` and `<html data-transparency="off">`; prefs key `mosaic.system.v1`, shape `{v:1, theme, motion, transparency, scale:100}` (see `openScene` in `e2e/scenes.spec.ts`).
- Text contrast at least 4.5:1 in dark and light. Colours from tokens only; no hex in components.
- Reduce transparency (docs/03 §4): no blur, no glow, no ambient shadow, 150 ms fades.
- Every interactive element is a real button, input or link with a visible focus ring (≥ 2 px outline).
- Do not fix by hiding content from assistive tech, disabling an axe rule, or removing a docs/03 effect outside Reduce mode.
- No new dependency. Small commits, one per task.

## Review Focus
- Unknown `?scene=` id: falls back to `work` and passes axe (Task 2).
- `boot` and other held scenes with Reduce motion on: no infinite animation keeps running (Task 3).
- Reduce transparency on: no `backdrop-filter` or `blur()` filter on any element, including panels, sheets and the lock screen (Task 3).
- Every visible button, input, link and `[tabindex]` shows a focus ring after keyboard focus (Task 4).
- Axe `color-contrast` marked "incomplete" (gradients, images) is reviewed by hand, not ignored (Task 5).

---

### Task 1: Export the scene list and keep it honest

**Files:**
- Modify: `src/shell/scenes.ts`
- Create: `src/shell/scenes.test.ts`

**Interfaces:**
- Produces: `export const SCENE_IDS: SceneId[]` (all keys of `SCENES`).

- [ ] **Step 1: Write the failing test** in `scenes.test.ts`: `it("every non-wildcard id in docs/04 is a scene", …)` reads `docs/04-screens.md` with `fs`, collects ids from table cells matching `` | `id` | `` (skip ones containing `*`, and the text "(default)"), and expects each to be in `SCENE_IDS`, except `bench` (documented non-goal of Phase 6). Second test: `SCENE_IDS` has no duplicates and contains `work`, `boot`, `roomdesk`.
- [ ] **Step 2: Run** `npx vitest run src/shell/scenes.test.ts`. Expected: FAIL, `SCENE_IDS` not exported.
- [ ] **Step 3: Implement** `export const SCENE_IDS = Object.keys(SCENES) as SceneId[]` below `SCENES`.
- [ ] **Step 4: Run** the same command. Expected: PASS. If a docs id is missing, that is a real gap: add it to the exception list only with a comment saying why.
- [ ] **Step 5: Commit** `test: list every scene id and check it against docs/04`.

### Task 2: The scene sweep with axe

**Files:**
- Create: `e2e/helpers/sweep.ts`, `e2e/a11y.spec.ts`

**Interfaces:**
- Consumes: `SCENE_IDS` from Task 1 (import from `../src/shell/scenes`; if that import pulls browser-only modules and fails under Playwright, instead write the ids to `e2e/helpers/scene-ids.json` from a Vitest test and read that, and say so in the commit).
- Produces: `openReduced(page, scene, theme): Promise<void>` in `helpers/sweep.ts`: seeds prefs `{theme, motion:"off", transparency:"off"}` via `addInitScript`, `emulateMedia({reducedMotion:"reduce"})`, goes to `/?scene=<id>`, waits for `"__shell" in window`, then waits until `html[data-theme]` equals `theme`. Also exports `trackProblems(page): string[]` collecting `console` errors and `pageerror` messages.

- [ ] **Step 1: Write the failing spec.** For each `id` of `SCENE_IDS` and each theme in `["dark","light"]`: test `axe: <id> <theme>` opens with `openReduced`, expects `problems` to equal `[]`, and expects `new AxeBuilder({page}).analyze()` violations to equal `[]`. Plus `test("unknown scene falls back to work")` opening `/?scene=nope` and expecting `win-code` visible and axe clean. Viewport 1440 × 900.
- [ ] **Step 2: Run** `npx playwright test e2e/a11y.spec.ts --reporter=line`. Expected: runs every scene; record the failing list (this is the baseline) in the commit message body. Failures here are findings for Task 5, not a reason to change the test.
- [ ] **Step 3: Commit** the spec and helper as `test: axe sweep over every scene in both themes`, leaving failures listed, no skips.

### Task 3: Reduce motion and Reduce transparency rules

**Files:**
- Modify: `e2e/a11y.spec.ts`, `e2e/helpers/sweep.ts`

**Interfaces:**
- Produces in `sweep.ts`: `infiniteAnimations(page): Promise<string[]>` (names of running animations from `document.getAnimations()` whose effect timing `iterations` is `Infinity`) and `blurred(page): Promise<string[]>` (selector hints of elements whose computed `backdropFilter` or `filter` contains `blur(`).

- [ ] **Step 1: Write failing tests** per scene and theme (same loop): after `openReduced`, `infiniteAnimations` equals `[]` and `blurred` equals `[]`.
- [ ] **Step 2: Run** the spec filtered with `-g "reduce"`. Expected: FAIL for any scene that animates forever or blurs under Reduce; list them.
- [ ] **Step 3: Commit** `test: Reduce motion and Reduce transparency hold on every scene`.

### Task 4: Focus rings

**Files:**
- Modify: `e2e/a11y.spec.ts`, `e2e/helpers/sweep.ts`

**Interfaces:**
- Produces: `unringed(page): Promise<string[]>`: presses Tab once so the page is in keyboard mode, then for each visible `button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])` (cap 200, skip `inert` and `aria-hidden` ancestors) calls `.focus()` and returns a label for those whose computed `outlineStyle` is `none` or `outlineWidth` is under 2 px and whose `boxShadow` is `none`.

- [ ] **Step 1: Write failing test** `focus rings: <id> <theme>` for each scene in both themes: `unringed` equals `[]`.
- [ ] **Step 2: Run** with `-g "focus rings"`. Expected: FAIL listing elements. Note that scenes like `boot` may have no interactive elements and must pass trivially.
- [ ] **Step 3: Commit** `test: every interactive element shows a focus ring`.

### Task 5: Fix what the sweep found

**Files:**
- Modify: whichever components, CSS modules or tokens the failures point at (`src/**`), plus `docs/02-design-system.md` only if a token value changes.
- Test: the sweep from Tasks 2 to 4.

**Interfaces:** none new.

- [ ] **Step 1:** Group failures from Tasks 2 to 4 by cause (one rule or one component). Work one group at a time, in this order: axe violations, focus rings, Reduce transparency, Reduce motion.
- [ ] **Step 2:** For each group fix the root cause in the shared component or token (grep every use before editing), then re-run only the affected tests. Contrast fixes change a token or a colour pairing, never add a hex value to a component.
- [ ] **Step 3:** If a failure is a genuine false positive (axe cannot read a gradient), add the exact selector and rule to a documented allowlist in `helpers/sweep.ts` with a one-line reason and the manual contrast ratio measured in both themes. No blanket disables.
- [ ] **Step 4:** Review axe `incomplete` results for `color-contrast` once per theme across scenes: add a test helper that prints their count and node targets to the console during a manual run (not asserted), then check each by eye with the computed colours. Record the outcome in the PR description.
- [ ] **Step 5: Run** the whole sweep: `npx playwright test e2e/a11y.spec.ts`. Expected: all pass.
- [ ] **Step 6: Commit** one commit per cause: `fix: <cause>`.

### Task 6: Full checks and wrap-up

**Files:**
- Modify: `docs/07-web-architecture.md` (Testing section: one line that `e2e/a11y.spec.ts` is the all-scenes accessibility sweep).

- [ ] **Step 1: Run** `npm run lint`, `npm run typecheck`, `npm test`, `npm run e2e`. Expected: all pass; report any that cannot run.
- [ ] **Step 2: Manual keyboard run** of the six-step demo script in docs/01 with the mouse unused, once per theme, noting anything that traps focus or needs a pointer.
- [ ] **Step 3: Commit** the docs line and open the PR for `phase-7a` with the baseline failure list, what was fixed, and the manual checks done.

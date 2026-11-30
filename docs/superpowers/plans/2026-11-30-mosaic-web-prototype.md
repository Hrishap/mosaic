# MOSAIC OS Web Prototype Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the simulated Next.js web prototype of MOSAIC OS, phases 0–7 of `docs/09-build-plan.md` Track A.

**Architecture:** Static-exported Next.js App Router app. Pure-logic `engine.ts` per feature, zustand slices, CSS Modules over `design/tokens.css`, one scheduler for all timers, scenes as functions returning full initial state. Port behaviour from `design/source/Desktop.dc.html` by method name (map in `docs/07`), never its structure.

**Tech Stack:** Next.js (App Router, `output: 'export'`), React, TypeScript strict, zustand, vitest, Playwright, @axe-core/playwright. Versions: whatever `create-next-app` installs; record them in README.

**Spec:** `docs/superpowers/specs/2026-11-30-mosaic-web-prototype-design.md` (scope and decisions); product and visual spec is the handoff in `CLAUDE.md` and `docs/01–10`.

**Plan scope:** Phase 0 is detailed below and ready to run. Phases 1–7 are outlined; each gets its own detailed plan at its start (handoff prompt: read the phase's rows in `docs/04` with screenshots and sources first). Writing them now would be guesswork about code that does not exist yet.

## Global Constraints

- Radius 0; one cut corner per element: 9 / 14 / 16 px. Hard offset shadows, no blur except `docs/03`.
- Colours only via CSS variables from `tokens.css`; no hex in components.
- Geist for UI, JetBrains Mono for code, paths, times, counts. No emoji, no decorative icons.
- Mint = active/safe/done; amber = approval/isolation/caution only; red = destructive only.
- State never by colour alone (status badges are words: Read only, Needs approval, Skipped, Done, Undone, Cannot undo).
- Text contrast ≥ 4.5:1 in dark and light. Reduce motion and Reduce transparency must work everywhere.
- Every interactive element is a real button/input/link with visible 2 px mint focus ring.
- TypeScript strict; no `any` without a why-comment. One window node per app; motion never remounts windows.
- Everything simulated and labelled; never collect real passwords, keys or tokens.
- Stage 1440×900 scaled to fit; below ~900 px wide show an explanation and the guide.
- localStorage keys `mosaic.<area>.v1`, in try/catch; never store a password; provide "reset demo data".
- Ask before adding any dependency not listed in the Tech Stack. Small commits, one feature each; lint, type check, unit and e2e pass before a task is done.
- Fictional clock: Friday 27 November 2026, 14:20.

## Review Focus

1. Corrupt, wrong-version or unavailable localStorage → defaults, no crash (Task 2).
2. Reduce motion via OS setting with no stored preference → animations off (Task 2).
3. Light theme text pairs below 4.5:1 (Task 2).
4. Unknown `?scene=` id → normal desktop, saved data untouched (Phase 1 plan).
5. Ctrl K / Ctrl Space pressed while a browser field outside the desktop has focus → not hijacked (Phase 1 plan).

---

## Phase 0: Foundations

File map (all under project root):
`package.json`, `next.config.ts`, `vitest.config.ts`, `playwright.config.ts`, `README.md` (versions)
`src/app/{layout,page}.tsx`, `src/app/design/page.tsx`
`src/styles/{tokens.css,globals.css}`
`src/features/preferences/{engine.ts,engine.test.ts}`, `src/store/preferences.ts`
`src/ui/{CutCorner,Button,Badge,Tab,Gate}.tsx` + `.module.css`, `src/ui/ui.test.tsx`, `src/ui/contrast.test.ts`
`e2e/design.spec.ts`

### Task 1: Import handoff and scaffold

**Files:** Create project scaffold; unzip handoff so `CLAUDE.md`, `docs/`, `design/` sit at root (keep existing `docs/superpowers/`).

**Interfaces:** Produces npm scripts `lint`, `typecheck` (`tsc --noEmit`), `test` (`vitest run`), `e2e` (`playwright test`), `build` (static export to `out/`).

- [ ] **Step 1:** Unzip `C:\Users\hrish\OneDrive\Desktop\mosaic-handoff.zip`, move `mosaic-handoff/*` to the project root (leave `design/source/_archive-v1` alone; never build from it). `git init`; `.gitignore` adds `node_modules`, `.next`, `out`, `test-results`, `playwright-report`.
- [ ] **Step 2:** Scaffold with `npx create-next-app@latest` (TypeScript, ESLint, App Router, `src/`, no Tailwind, alias `@/*`). If it refuses the non-empty folder, scaffold in a temp folder and move files in.
- [ ] **Step 3:** `npm i zustand`; `npm i -D vitest @playwright/test @axe-core/playwright`; `npx playwright install chromium`. Set `output: 'export'` in `next.config.ts`; enable `"strict": true`; add scripts above.
- [ ] **Step 4:** Add `src/smoke.test.ts` asserting `1 + 1 === 2` (replaced in Task 2). Run `npm run lint && npm run typecheck && npm test && npm run build`. Expected: all pass, `out/index.html` exists.
- [ ] **Step 5:** Record installed versions and the "simulated prototype" note in `README.md`. Commit: `chore: scaffold next app and import design handoff`.

### Task 2: Tokens, fonts, preferences

**Files:** `src/styles/tokens.css` (copy of `design/tokens.css`), `globals.css`, `src/app/layout.tsx`, `src/features/preferences/engine.ts`, `src/store/preferences.ts`; tests `engine.test.ts`, `src/ui/contrast.test.ts`.

**Interfaces:**
- Produces `type Prefs = { theme: 'dark'|'light'; motion: 'on'|'off'; transparency: 'on'|'off'; scale: 90|100|110|125 }`
- Produces `DEFAULT_PREFS: Prefs`, `parsePrefs(raw: string | null): Prefs`, `serializePrefs(p: Prefs): string` (embeds `v: 1`).
- Produces `usePreferences` zustand store with `set(partial: Partial<Prefs>)`, persisting to `mosaic.system.v1`, and applying `data-theme`, `data-motion`, `data-transparency` on `<html>`.

- [ ] **Step 1: Tests (`engine.test.ts`):** `parsePrefs(null)` equals defaults; `parsePrefs('{bad')` equals defaults; `parsePrefs('{"v":2,...}')` equals defaults; round-trip `parsePrefs(serializePrefs(p))` equals `p`; a store test with `localStorage.setItem` throwing does not throw on `set`. (Review Focus 1.)
- [ ] **Step 2: Contrast test (`contrast.test.ts`):** parse both theme blocks of `tokens.css`; assert contrast ≥ 4.5 for `--tx`/`--win`, `--tx`/`--spine`, `--mu`/`--win`, `--mu`/`--win2`, `--mintx`/`--win`, `--ambx`/`--win`, `--red`/`--win` in dark and light. If a pair fails, report it in README open issues; do not edit tokens silently. (Review Focus 3.)
- [ ] **Step 3:** Run tests; expected FAIL (modules missing).
- [ ] **Step 4:** Implement per Interfaces. Load Geist and JetBrains Mono via `next/font`, mapped to `--font-ui` / `--font-mono`. `globals.css`: body on `--ink`, `[data-motion="off"]` handled by tokens.css; add `[data-transparency="off"]` rule removing backdrop blur (`--blur-layer: 0px`). When no stored motion preference exists, rely on tokens.css `prefers-reduced-motion` rule (Review Focus 2; verified in Task 4 e2e).
- [ ] **Step 5:** Run `npm test`; expected PASS. Commit: `feat: tokens, fonts and preferences store`.

### Task 3: UI primitives

**Files:** `src/ui/{CutCorner,Button,Badge,Tab,Gate}.tsx` with CSS Modules; test `src/ui/ui.test.tsx` using `react-dom/server` `renderToStaticMarkup` (no new test library).

**Interfaces (Produces):**
- `CutCorner({ size: 's'|'m'|'l'; as?: ElementType; className?; children })`: top-right clip 9/14/16 px via `--cut-*`.
- `Button({ size?: 32|40|46; variant?: 'default'|'primary'|'amber'|'danger' } & ButtonHTMLAttributes)`: always `<button type="button">`; amber is the only approving colour.
- `BADGE_STATUSES = ['Read only','Needs approval','Skipped','Done','Undone','Cannot undo'] as const`; `Badge({ status })` renders the word.
- `Tab({ label: string; active: boolean; onSelect(): void })`: `role="tab"`, `aria-selected`, 34 px high, 20 px slant; active tab uses `--tx` inverted.
- `Gate({ label?: string })`: amber line, default label "Your approval", `role="separator"`.

- [ ] **Step 1: Tests:** Button renders `type="button"` and height 40 for `size={40}` by default class; Badge for each of `BADGE_STATUSES` contains exactly that text; Tab has `role="tab"` and `aria-selected="true"` when active; Gate has `role="separator"` and "Your approval"; `grep` check test: no `#[0-9a-fA-F]{3,6}` hex literals in `src/ui/*.css` and no `border-radius` other than 0.
- [ ] **Step 2:** Run; expected FAIL.
- [ ] **Step 3:** Implement per Interfaces; focus ring is `outline: 2px solid var(--mint); outline-offset: -2px` on `:focus-visible`.
- [ ] **Step 4:** Run `npm test`; expected PASS. Commit: `feat: ui primitives`.

### Task 4: /design gallery and checks

**Files:** `src/app/design/page.tsx`, `src/app/page.tsx` (stub: link to `/design`), `e2e/design.spec.ts`, `playwright.config.ts` (serves `out/` or `next start`).

**Interfaces:** Consumes `usePreferences`, all `src/ui` primitives. Produces `/design` showing: colour swatches from tokens, type scale, shadows, every Button size and variant, all six Badges, Tab, Gate, and toggles for theme, Reduce motion, Reduce transparency.

- [ ] **Step 1: e2e tests:** `/design` loads with no console errors; axe reports no violations in dark and in light (toggle via the page control); Tab key reaches every button with a visible focus outline; with `page.emulateMedia({ reducedMotion: 'reduce' })` the computed `transition-duration` of a Button is `0s`; reload keeps the chosen theme.
- [ ] **Step 2:** Run `npm run e2e`; expected FAIL.
- [ ] **Step 3:** Build the page from the primitives; no business logic.
- [ ] **Step 4:** Run `npm run lint && npm run typecheck && npm test && npm run build && npm run e2e`; expected all PASS. Take a 1440×900 screenshot in both themes and compare by eye with `design/screens/SystemV2.jpg`; list differences in the commit body.
- [ ] **Step 5:** Commit: `feat: design gallery and a11y checks`. Phase 0 done.

---

## Phases 1–7 (outline; detailed plan written at each phase start)

| Phase | Deliverables | Done when (docs/09) | Key tests |
|---|---|---|---|
| 1 Desktop | `sim/` scheduler and clock; shell slice; Stage scaling; Spine; Wallpaper; WorkspaceTabs; Window (drag, resize, snap, link, min/max, one node per app); Menu; Toast; SnapPreview; apps Code, Browser, Terminal, Files, Notes; scenes Desktop, Arrange, Light; global keys | Matches Desktop, SceneArrange, SceneLight; keyboard works | snapping engine (808/516/top), z-order, scene function purity, **unknown `?scene=`** and **key capture only with desktop focus** (Review Focus 4, 5), <900 px message |
| 2 Core flows | Launcher, MOSAIC AI (plan states, gate, approve, undo), Search with "why it matched", Spaces + snapshots, History ledger, Safe Space, Settings, docs/03 effects; decide docs/10 items 1–4 | Demo script (docs/01) end to end; both Reduce settings pass | permissions engine, undo engine, plan state machine, e2e of the six demo steps (one keyboard-only run). **Release checkpoint** |
| 3 Session, notifications | Boot, setup, login, lock, recovery; notification engine (priorities, 3 banners, 7 s, Focus); Quick Settings | Startup and Notifications scenes | notification rules, approvals never from lock screen |
| 4 Memory, Modes, Software | Three feature areas with stores | Their scenes; undo and confirm paths tested | default exclusions, delete-index confirm, mode apply/undo, install permission review |
| 5 Agents | Agent Hub, sessions, approval sheet | Agent scenes; no credential input anywhere | session states, approval never steals focus, e2e asserts no password/key inputs |
| 6 Rooms | Setup, tracks, tasks, review, tests, merge | Conflict, failing-test and merge paths tested | same-file conflict engine, failing test blocks merge, explicit merge confirm |
| 7 Release | a11y and perf pass, `/guide` with current screenshots, static deploy | Public link opens cleanly in a fresh browser | axe on every scene in both themes, both Reduce settings |

## Self-review

- Spec coverage: scope (0–7), stack, structure, one-feature-per-commit, dependency rule, Phase 2 open questions, risks (Ctrl K, blur performance) are all mapped; font licences matter only for the Track B disk image.
- Types: `Prefs`, `usePreferences`, `BADGE_STATUSES` names are used identically across Tasks 2–4.
- Known gap: phases 1–7 are deliberately not task-level; that is the intended handoff cadence.

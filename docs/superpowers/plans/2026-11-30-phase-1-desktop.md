# Phase 1 Desktop Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the simulated desktop at `/`: Stage, Spine, wallpaper, windows (drag, resize, snap, maximize, minimize, link), three workspaces, menus, toasts, the Arrange panel, and the apps Code, Browser, Terminal, Files, Notes (plus Reader, see Open decisions). Scenes `work` (default), `arrange`, `light` match `design/screens/Desktop.jpg`, `SceneArrange.jpg`, `SceneLight.jpg`.

**Architecture:** Pure engines in `src/shell/engine.ts` (window maths, presets, snapping) and `src/sim/` (clock, scheduler); a zustand `shell` slice calls them; React views only render and dispatch. One DOM node per app per session: windows are never unmounted, minimized ones are hidden with `inert`. Scenes are functions returning a full `ShellState`.

**Tech Stack:** as the master plan (`docs/superpowers/plans/2026-11-30-mosaic-web-prototype.md`). No new dependency; ask first.

**Spec:** `docs/superpowers/specs/2026-11-30-mosaic-web-prototype-design.md`; behaviour in `docs/06-behaviour.md`; measures in `docs/02-design-system.md`; source of truth for values is `design/source/Desktop.dc.html` (anchors below). Handoff rules in `CLAUDE.md` apply to every task.

## Global Constraints

All Global Constraints of the master plan, plus:
- Stage is 1440×900, scaled to fit; windows live in the 1372 px area right of the 68 px Spine (window x,y are relative to that area, source: `open`, `preset`). Below ~900 px viewport width show a short explanation and a link to `/guide`.
- Window: tab 34 px high, 62% of window width, min 300, 20 px slant; body top edge 3 px; min size 340×220; open 240 ms (rises from lower left, from 97%), minimize 190 ms toward the Spine, close 180 ms, arrange/maximize 320 ms, focus change 200 ms, easing `cubic-bezier(.2,.8,.2,1)`; menus and snap preview 120 ms; toast 7 s; workspace restore +55 ms per window.
- Snap: left 808 px, right 516 px, top fills; mint outline preview. Drop targets 236×64 px, only while dragging.
- Animate only `opacity` and `transform`. Gestures and background events never approve, close or move anything: a cancelled pointer never snaps or moves a window.
- Every control is a real button/input/link with the visible focus ring from the Phase 0 `--focus` token.
- Everything simulated and labelled; Terminal runs only scripted commands; Files uses an in-memory fixture, no real file access.
- Tests with each task; before each commit: `npm run lint && npm run typecheck && npm test && npm run build`; e2e for UI tasks.

## Review Focus

1. Unknown or malformed `?scene=` → normal `work` desktop; a scene never overwrites saved preferences (Task 3, Task 9).
2. Drag and resize maths when the stage is scaled (viewport ≠ 1440 wide): deltas divide by the scale (Task 2, Task 5).
3. `pointercancel`, lost capture or Esc during a drag ends it with no snap, no move to a workspace and no stuck ghost (Task 5).
4. Typing in Code, Notes and Terminal inputs is never hijacked by desktop shortcuts, and shortcuts fire only while focus is inside the desktop (Task 8).
5. Minimized windows are unreachable by Tab and hidden from screen readers; maximizing and restoring never remounts an app (Task 5).
6. A window dragged mostly off the stage can always be recovered: clamp keeps 120 px visible (Task 2).

## Open decisions (need your answer before Task 1)

1. **Spine buttons for later phases** (launcher, AI, search, spaces, history, safe space, settings, notifications, quick settings): render all of them as in the design; until their phase, activating one shows a toast "Not built yet (Phase N)". Recommended.
2. **Reader app:** Thesis (workspace 02) opens Reader (`AppPdf`). Phase 1 includes a simple Reader so Thesis is not empty; it is not in docs/09's list of five.
3. **Keyboard alternative to dragging:** handoff has none. Proposed: focused window tab, `Alt`+Arrow moves 16 px, `Alt+Shift`+Arrow resizes 16 px, `Alt+Enter` maximizes. Needed for "keyboard reaches everything" (docs/02). Not in the design; yours to accept.
4. **Pre-paint theme script:** add a small static inline script in `layout.tsx` that applies stored theme before first paint (fixes the light-theme flash noted in Phase 0). Recommended.

## File map

`src/sim/{clock.ts,scheduler.ts}` · `src/shell/{types.ts,apps.ts,engine.ts,fixtures.ts,scenes.ts}` (+ tests) · `src/store/shell.ts` · `src/shell/{Stage,Spine,Wallpaper,WorkspaceTabs,Window,SnapPreview,Menu,Toast,ArrangePanel}.tsx` with CSS Modules · `src/apps/{code,web,term,files,notes,pdf}/` · `src/app/page.tsx` · `e2e/desktop.spec.ts`.
Source anchors in `Desktop.dc.html`: `apps()` 259, `snapshots()` 287, `make()` 300, `focus/opened/open/preset` 905-928, drag `startDrag/onMove/onUp` 929-967, window switcher 970 (Phase 2), `openMenu` 1037, `moveWin` 1051, `say` (toast) 1161, `attachKeys` 1178, Spine markup 229, `renderVals` 2867.

---

### Task 1: Simulated clock and scheduler

**Files:** Create `src/sim/clock.ts`, `src/sim/scheduler.ts`, `src/sim/sim.test.ts`.

**Interfaces — Produces:**
- `FICTIONAL_NOW: Date` = Friday 27 November 2026 14:20 (local); `formatClock(d: Date): { hh: string; mm: string; day: string }` → `{hh:'14',mm:'20',day:'FRI 27'}`.
- `type Scheduler = { after(ms: number, fn: () => void): number; cancel(id: number): void; step(ms: number): void }`; `createManualScheduler(): Scheduler` (time moves only via `step`, runs due callbacks in order) and `browserScheduler: Scheduler` (wraps `setTimeout`, `step` throws).

- [ ] **Step 1: Tests:** `formatClock(FICTIONAL_NOW)` equals the object above; manual scheduler: `after(100,a)`, `after(50,b)`, `step(60)` runs only b, `step(40)` then runs a; `cancel` prevents a run; callbacks scheduled inside a callback run in the same `step` if due.
- [ ] **Step 2:** Run `npm test -- sim`; expect FAIL.
- [ ] **Step 3:** Implement per Interfaces. **Step 4:** run; expect PASS. **Step 5:** commit `feat: simulated clock and scheduler`.

### Task 2: Window engine (pure)

**Files:** Create `src/shell/types.ts`, `src/shell/apps.ts`, `src/shell/engine.ts`, `src/shell/engine.test.ts`.

**Interfaces — Produces:**
- `type AppId = 'code'|'web'|'term'|'files'|'notes'|'pdf'`; `type Win = { app: AppId; x: number; y: number; w: number; h: number; z: number; min: boolean; max: boolean; group: string | null }`; `type Rect = { x: number; y: number; w: number; h: number }`.
- `APPS: Record<AppId, { name: string; color: string; glyph: string; title: string; w: number; h: number }>` from `apps()` (Code 756×604, Browser 760×520, Terminal 520×350, Files 760×500, Notes 560×520, Reader 700×760). `color` strings are token names or the app's accent as in source; components must not use hex (map to tokens or a documented `--app-*` token set in `globals.css`; Task 6 decides).
- `topZ(wins: Win[]): number`; `activeApp(wins: Win[]): AppId | null`; `focusApp(wins: Win[], app: AppId): Win[]`; `openApp(wins: Win[], app: AppId): Win[]`; `applyPreset(kind: 'build'|'review'|'focus', wins: Win[]): Win[]`; `moveTo(o: Rect, dx: number, dy: number): { x: number; y: number }`; `resizeTo(o: Rect, mode: 'e'|'s'|'se', dx: number, dy: number): { w: number; h: number }`; `snapGhost(px: number, py: number): Rect | null` (px, py already in stage-area coordinates); `toggleMax(wins: Win[], app: AppId): Win[]`; `linkFront(wins: Win[]): Win[]`.

- [ ] **Step 1: Tests (values from source):**
  - `openApp([], 'code')[0]` has `x:280, y:138, w:756, h:604`, `z:1`; opening an app already present only raises its `z` and sets `min:false` (one window per app); third window of a workspace offsets x by `(wins.length % 3) * 28 - 28`.
  - `activeApp` ignores minimized windows; `focusApp` on the active app returns the same array reference.
  - `applyPreset('build', [code, web, term])` gives code `[16,16,808,868]`, web `[840,16,516,488]`, term `[840,520,516,364]` with z `top+3, top+1, top+2`; apps not in the preset are minimized (`min:true`); missing preset apps are added at z 0 then placed; `'review'`: web `[16,16,872,868]`, code `[904,16,452,560]`, notes `[904,592,452,292]`; `'focus'` places the active app (default `code`) at `[190,24,992,852]`.
  - `moveTo({x:100,y:100,w:700,h:500}, 5000, 5000)` → `{x:1300, y:860}`; `moveTo(o, -9999, -9999)` → `{x: -o.w + 120, y: 0}` (Review Focus 6).
  - `resizeTo` never below 340 wide or 220 high; mode `'e'` leaves `h`, `'s'` leaves `w`.
  - `snapGhost(10, 400)` → `[16,16,808,868]`; `snapGhost(1360, 400)` → `[840,16,516,868]`; `snapGhost(600, 4)` → `[16,16,1340,868]`; `snapGhost(600,400)` → `null`.
  - `toggleMax` twice restores the original frame; `linkFront` gives the two highest non-minimized windows one shared non-null `group`, and calling it again unlinks them.
  - Scale test for Review Focus 2: a helper `pointerDelta(client: number, start: number, scale: number): number` equals `(client - start) / scale`; with scale 0.5 a 100 px pointer move is 200 stage px.
- [ ] **Step 2:** run, expect FAIL. **Step 3:** implement (read `opened`, `preset`, `onMove`, `onUp`, and the `max` handling in `Desktop.dc.html` for the maximize frame; use the source value and note it in a comment). **Step 4:** PASS. **Step 5:** commit `feat: window engine`.

### Task 3: Shell state, fixtures and scenes

**Files:** Create `src/shell/fixtures.ts`, `src/shell/scenes.ts`, `src/store/shell.ts`, tests `src/shell/scenes.test.ts`, `src/store/shell.test.ts`.

**Interfaces — Produces:**
- `type SpaceId = 'dev'|'study'|'reel'`; `SPACES` (names, numbers 01–03, colours mint/amber/coral, subtitles "Development · saved 14:12 · 2 tests failing" etc. from `make()`/`renderVals`); `SNAPSHOTS: Record<SpaceId, { name: string; when: string; missing: string[]; wins: Win[] }[]>` from `snapshots()`.
- `type ShellState = { current: SpaceId; sets: Record<SpaceId, Win[]>; panel: null | 'arrange'; menu: MenuState | null; toast: Toast | null; drag: DragState | null; ghost: Rect | null; theme: 'dark' | 'light' }`.
- `type SceneId = 'work' | 'arrange' | 'light'`; `sceneFromSearch(search: string): { id: SceneId; state: ShellState }` (unknown, empty, repeated or non-string → `work`; `arrange` = build preset on `dev` with `panel:'arrange'`; `light` = `theme:'light'`).
- `useShell` zustand store with actions `open(app)`, `focus(app)`, `minimize(app)`, `close(app)`, `toggleMax(app)`, `setSpace(id)`, `startDrag(app, mode, pointer)`, `moveDrag(pointer)`, `endDrag()`, `cancelDrag()`, `setPanel`, `openMenu`, `closeMenu`, `say(title, body, tone)`, `applyScene(state)`.

- [ ] **Step 1: Tests:** `sceneFromSearch('?scene=nonsense')`, `''`, `'?scene='`, `'?scene=work&scene=light'` all yield `work` (Review Focus 1); `arrange` has `panel:'arrange'`; `light` sets theme light **without** calling the preferences store (assert preferences storage untouched via the fake storage from Phase 0); `cancelDrag` restores original frames and leaves no ghost (Review Focus 3); `endDrag` with a ghost applies the snap, without one keeps the moved frame; `close` removes the window; `minimize` then `open` restores it.
- [ ] **Step 2:** FAIL. **Step 3:** implement; fixtures copy values from `snapshots()`; store calls engine functions only. **Step 4:** PASS. **Step 5:** commit `feat: shell state and scenes`.

### Task 4: Stage, scaling and small-screen message

**Files:** Create `src/shell/Stage.tsx`, `Stage.module.css`, `SmallScreen.tsx`; modify `src/app/page.tsx`.
**Interfaces:** Consumes `sceneFromSearch`, `useShell`. Produces `Stage({ children })`: fixed 1440×900 box scaled by `min(vw/1440, vh/900)` via `transform`, exposes the scale through React context `useStageScale(): number`.

- [ ] **Step 1: e2e (`e2e/desktop.spec.ts`):** at 1440×900 the stage rect is 1440×900 and `useStageScale` is 1; at 1000×700 the stage fits inside the viewport (scale < 1) and at 800×600 the small-screen message with a `/guide` link shows instead of the desktop.
- [ ] **Step 2:** FAIL. **Step 3:** implement; page reads `window.location.search` after mount (static export), wrapped so first render equals the `work` scene (no hydration mismatch). **Step 4:** PASS. **Step 5:** commit `feat: stage scaling`.

### Task 5: Window component

**Files:** Create `src/shell/Window.tsx`, `Window.module.css`, `SnapPreview.tsx`; extend `desktop.spec.ts`.
**Interfaces:** Consumes `useShell`, `useStageScale`, `APPS`. Produces `Window({ app, children })`: slanted tab (title, Minimize/Maximize/Close real buttons with accessible names), body with 3 px top edge, active/inactive shadow and `--inactive-filter`, resize handles (right, bottom, 18 px stepped corner), double-click tab maximizes (buttons on the tab are not drag handles), pointer events with `setPointerCapture`; `SnapPreview` shows the mint outline for the ghost (120 ms).

- [ ] **Step 1: e2e:** drag the Code tab 100 px right → x increases by 100 / scale; drag to the left edge shows the ghost `[16,16,808,868]` and release snaps; Escape or `pointercancel` mid-drag restores the frame, no ghost (Review Focus 3); resize via the corner stops at 340×220; double-click tab maximizes, again restores; Minimize hides the window and its controls are not tabbable and `aria-hidden` (Review Focus 5); the same DOM node survives maximize/minimize/restore (store a `data-testid` element handle and compare identity); the window tab shows a visible focus ring on keyboard focus.
- [ ] **Step 2:** FAIL. **Step 3:** implement (CSS `transform` for position/animation; `will-change` only during drag). **Step 4:** PASS + axe on the stage. **Step 5:** commit `feat: window component`.

### Task 6: Spine, wallpaper, workspace tabs

**Files:** Create `Spine.tsx`, `Wallpaper.tsx`, `WorkspaceTabs.tsx` (+ CSS Modules); extend `desktop.spec.ts`; extend `contrast.test.ts` for any new text pairs.
**Interfaces:** Consumes `useShell`, `SPACES`, `formatClock`. Produces: Spine `<nav aria-label="Spine">` 68 px with launch/places/running apps/status/time exactly as the screenshot (logo, 9 system buttons, running-app buttons with active marker, quick-settings buttons, clock `14 / 20 / FRI 27`, badge `9`); system buttons of later phases show the "Not built yet (Phase N)" toast (Open decision 1). `WorkspaceTabs`: large number (Geist 700, 92 px), name and subtitle, three workspace cards with window counts; `role="tablist"`, Arrow-key roving tabindex, `aria-controls` pointing at the workspace region (Phase 0 carry-over). Wallpaper: solid-token composition per `Desktop.jpg` (no gradient, no living wallpaper).

- [ ] **Step 1: e2e:** Spine is 68 px wide and `nav[aria-label=Spine]`; clicking a running-app icon focuses/restores that window; ArrowRight/Left moves between workspace tabs, Enter or click switches workspace and each keeps its own windows; later-phase buttons show the toast text and change nothing else; axe clean.
- [ ] **Step 2:** FAIL. **Step 3:** implement. **Step 4:** PASS. **Step 5:** commit `feat: spine, wallpaper, workspaces`.

### Task 7: Apps (five commits, one per app, plus Reader)

Order: Notes, Terminal, Code, Browser, Files, Reader. Each: Files `src/apps/<name>/{App.tsx,App.module.css,fixtures.ts,*.test.ts(x)}`, port from `design/source/App<Name>.dc.html` (`AppCode` 8 KB, `AppWeb` 7 KB, `AppTerm` 3 KB, `AppNotes` 4.5 KB, `AppFiles` 19 KB, `AppPdf`), one window each, content simulated and labelled where a user could take it as real.
**Interfaces:** each exports `default function <Name>App(): JSX.Element`, registered in `APPS`/`Window` content map in `src/shell/apps.tsx`.

- [ ] **Notes:** shows `standup-2026-11-27.md`, editable text area (local state only); test typing works and does not trigger shortcuts (Review Focus 4).
- [ ] **Terminal:** scripted commands only (`npm test`, `ls`, `git status`, `clear`, anything else → "simulated terminal: command not available"); pure `runCommand(input: string): { out: string[]; clear?: boolean }` with tests for each command and unknown input; no `eval`, no network, no real process; label "simulated" visible.
- [ ] **Code:** file tree, tabs `pulse.ts`/`pulse.test.ts`, line-highlight, banner "pulse.test.ts:18 still requests /v1" with a "Go to line" button that moves the highlight, status bar `feat/api-v2 · 3 changed · 2 failing`; syntax colours via tokens `--kw --str --fn --code` (add contrast pairs for them to `contrast.test.ts`, deferred from Phase 0).
- [ ] **Browser:** simulated page "pulse-web" with score 86, chart, recent checks; address bar is read-only text labelled simulated; tab switching `DevPulse · Overview` / `Pulse API v2`; no iframe, no network.
- [ ] **Files:** in-memory tree (Home, Downloads, Notes…), selection, F2 rename, Delete moves to Trash, Ctrl Shift N new folder (all keys only while Files has focus); pure `filesEngine.ts` with tests (rename conflict, trash, new folder naming `untitled folder`, `untitled folder 2`); `onLog` callback prop defaulting to a no-op for Phase 2 history.
- [ ] **Reader:** static page content from `AppPdf`; labelled simulated.
- [ ] Each app: unit tests for its engine, axe clean in both themes, commit `feat: <name> app`.

### Task 8: Menu, toast, global keys

**Files:** `Menu.tsx`, `Toast.tsx`, `src/shell/keys.ts` (+ tests, e2e).
**Interfaces:** `Menu`: 272 px wide, 32 px items, clamped to the stage, destructive item last in red, `role="menu"`/`menuitem`, Arrows/Home/End/Enter/Esc, focus returns to origin; context targets `desk`, `spine`, `window` (items from `openMenu`/`ctx` in source). `Toast`: `role="status"`, 7 s via the scheduler (hover/focus does not auto-close a toast being read is **not** specified: keep source behaviour), stacks at most as source. `attachDesktopKeys(root: HTMLElement, dispatch): () => void` handles only `Esc` (close top layer/panel/menu/toast), `Menu`/`Shift F10` (window options), and the Open-decision-3 keys if approved; ignores events when `e.target` is an input/textarea/contenteditable or focus is outside `root` (Review Focus 4).

- [ ] **Step 1: tests:** `keys.test.ts` with synthetic events: Esc closes in order menu → panel → toast; `Ctrl K` typed in an outside `<input>` is untouched and `preventDefault` is not called; shortcuts ignored when target is a textarea inside Notes. e2e: right-click desktop opens the menu, arrows move, Esc closes and restores focus; toast disappears after 7 s using the manual scheduler (inject through a `window.__scheduler` test hook only in non-production builds).
- [ ] **Step 2:** FAIL. **Step 3:** implement. **Step 4:** PASS. **Step 5:** commit `feat: menus, toasts, keyboard`.

### Task 9: Arrange panel and workspace restore

**Files:** `ArrangePanel.tsx`; modify `Spine`/store; tests.
**Interfaces:** panel "Arrange this space" with presets Build / Review / Focus (each applies `applyPreset`, toasts which windows were minimized, as `presets` in source line 3052), "Link two front windows" (`linkFront`), "Save layout"/"No saved layout yet"; opens from the Spine/menu and in scene `arrange`. Workspace restore from a snapshot staggers windows +55 ms (scheduler) and reports `missing` items (full flow with History comes in Phase 2; here `restore(space, idx)` only replaces windows and toasts the missing list).

- [ ] **Step 1: tests/e2e:** applying Build gives the three window frames from Task 2; the toast names minimized windows; linked windows move together and show the mint edge; Esc closes the panel; scene `arrange` opens it; restore staggers with the manual scheduler and toasts missing items.
- [ ] **Steps 2-5:** FAIL, implement, PASS, commit `feat: arrange panel and restore`.

### Task 10: Carry-overs from Phase 0

**Files:** `src/store/preferences.ts`, `src/app/layout.tsx`, `src/ui/CutCorner.module.css`, `Button.module.css`, `contrast.test.ts`.

- [ ] **Step 1: tests:** `set({ theme: 'bogus' } as unknown as Partial<Prefs>)` is rejected/ignored via `parsePrefs` (store validation); a stored-light hard load of `/` has `data-theme="light"` before first paint (Playwright reads `document.documentElement.dataset.theme` in an `addInitScript`-free `page.goto` then checks the attribute immediately after `domcontentloaded`); contrast test asserts each Button variant selector exists (renamed selector fails). *(Done already in Phase 0 final wave: selector existence; keep.)*
- [ ] **Step 3:** validate in `set`; add the small static inline script in `layout.tsx` (Open decision 4) — static string, no user data, no `dangerouslySetInnerHTML` of anything dynamic; consolidate the duplicated `.s` clip-path between Button and CutCorner into one shared class.
- [ ] **Step 5:** commit `refactor: phase 0 carry-overs`.

### Task 11: Scene acceptance, visual and accessibility pass

**Files:** `e2e/scenes.spec.ts`; report in the PR/commit body.

- [ ] **Step 1: e2e:** for `work`, `arrange`, `light` at 1440×900, motion off: no console errors, axe 0 violations (dark and light for each), one keyboard-only run reaching Spine, every window's tab buttons, workspace tabs and the Arrange panel; Reduce motion setting and OS emulation produce 0 s transitions on windows; Reduce transparency toggle still has no effect (documented, no blur until Phase 2).
- [ ] **Step 2:** take screenshots into the git-ignored scratch folder, compare by eye with `Desktop.jpg`, `SceneArrange.jpg`, `SceneLight.jpg`, list differences by severity, fix those above Minor.
- [ ] **Step 3:** `npm run lint && npm run typecheck && npm test && npm run build && npm run e2e` all pass. Commit `test: phase 1 scene acceptance`. Phase 1 done when: scenes match by eye, keyboard works, checks pass (docs/09).

---

## Self-review

- Spec coverage: every Phase 1 deliverable in docs/09 (Stage, Spine, wallpaper, windows, drag, resize, snap, workspaces, menus, toasts, five apps) maps to a task; Reader and keyboard-move are listed as open decisions; Phase 0 carry-overs (store validation, pre-paint script, Tab roving, clip-path duplication) are Task 6 and Task 10.
- Types: `Win`, `Rect`, `AppId`, `SpaceId`, `ShellState`, `Scheduler`, `sceneFromSearch` names are used identically across tasks.
- Gaps: maximize frame and exact Spine/Desktop markup are read from the source by the implementer (anchors given); app accent colours need a token decision in Task 6.

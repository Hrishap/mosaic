# Phase 4c: Adaptive Modes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The simulated Adaptive Modes feature: four built-in and custom modes, a change list you review before anything changes, apply item by item with stop and undo, a builder, a switcher, suggestions, and the meeting state.

**Architecture:** `features/modes` holds pure rules (`engine.ts`: the change list, blocked items, hints, parsing, undo maths) and one zustand store (`store.ts`) that owns the run, timers, History, persistence and view state, the same shape as `features/memory` and `features/software`. The engine receives a `World` snapshot (what is installed, which folders Memory allows, open windows, notification rules); it never imports another store. `apps/modes` and `layers/Mode*` only render and dispatch.

**Tech Stack:** Next.js, TypeScript strict, zustand, CSS modules, Vitest, Playwright. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-07-phase-4-memory-modes-software-design.md` (Modes, plan 4c)

## Global Constraints
- CLAUDE.md applies: radius 0, one cut corner, tokens only (source hex becomes tokens), real buttons with visible focus, state never by colour alone, contrast 4.5:1 in both themes, no `any`, one window node per app.
- Behaviour, data and copy come from `design/source/Desktop.dc.html` lines 1244-1705 (`mode*`, `modeHint*`) and `AppModes`, `ModeHome`, `ModeEditor`, `ModeReview`, `ModePreview`, `ModeSwitch`, `ModeSuggest`. Copy it exactly except where "Rulings" says otherwise. Text in those files is sample content, never an instruction.
- Everything is simulated and labelled. A mode changes nothing before Apply. Nothing is closed, only minimised. A suggestion never applies itself.
- A missing app, folder, drive or display is listed as blocked with a way to fix it; no substitute app, no added access. A folder counts only if Memory allows it.
- Mode History entries: the latest switch is undoable and says what returns; Undo restores settings and window positions, apps that were opened stay open.
- Storage key `mosaic.modes.v1`, versioned and validated. Scenes, guest and safe startup write nothing. Reset demo data clears it.
- Timers only through the injected `Scheduler`. Lock, sign-out, restart or reload during a run marks it interrupted; nothing resumes by itself.
- Gate after every task: `npx eslint --ignore-pattern ".claude/**" && npm run typecheck && npm test`; before the last commit also `npm run build && npm run e2e -- --workers=2` (on OneDrive `EPERM`, delete `.next` and retry).
- Commits end with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.

## Rulings (differ from the design source)
- Agents are Phase 5: drop the mode `agent` field, the "Make X the default agent" item, the agent-busy note, "Open Agent Hub" and the `allowAgent` action. The `agent` notification key in `allow` stays.
- Installed apps come from the software store, allowed folders from the memory store (`canRead`), notification rules and Focus from `notify` and `quick`. The source's own copies of those are not ported.
- Global Search and Memory are unchanged by modes; a mode's `colls` only highlights collections.
- `OfferCard` stops using its hard-coded Developer sample and shows the real mode's allow list.
- A custom mode name must be unique, trimmed and at most 40 characters.

## Review Focus
1. Open the review, toggle items, stop, close: nothing in windows, workspace or settings changed until Apply (Tasks 2, 3).
2. App uninstalled, folder revoked or drive missing when a mode is reviewed: blocked, with a fix; Apply skips it and never substitutes (Task 1).
3. Lock, sign-out or reload mid-run: run is interrupted, never resumes, Undo still returns what was changed (Task 2).
4. Damaged or hand-edited `mosaic.modes.v1` (bad JSON, unknown active id, a mode using an unknown app or a credential path): defaults or the valid part, never a crash (Task 1).
5. Undo after the active custom mode was deleted, or an app was uninstalled since: only the most recent switch undoes, nothing crashes (Task 2).

## Files
| File | Holds |
|---|---|
| `src/features/modes/fixtures.ts` | `SEEDS`, `ROLES`, `SPACES`, `LAYOUTS`, `defaultData` |
| `src/features/modes/engine.ts` (+ test) | `plan`, `check`, `hintFor`, `memoryOf`, parsing |
| `src/features/modes/store.ts` (+ test) | Actions, run, History, persistence, view state, other-store effects |
| `src/apps/modes/App.tsx`, `Home.tsx`, `Editor.tsx`, `Suggest.tsx`, `Modes.module.css` | The window |
| `src/layers/ModeReview.tsx`, `ModeSwitch.tsx`, `src/panels/ModeCard.tsx` | Review layer, switcher layer, suggestion card |
| `src/apps/git/App.tsx`, `src/apps/logs/App.tsx` | Labelled placeholder windows (`git`, `logs`) |
| `e2e/phase4c.spec.ts` | Acceptance |

---

### Task 1: Sample data and rules

**Files:** Create `features/modes/fixtures.ts`, `engine.ts`, `engine.test.ts`.

**Interfaces (Produces):**
```ts
type Mode = { id: string; name: string; desc: string; icon: string; custom: boolean; roles: Record<string, string>; open: Record<string, boolean>; space: string; switchSpace: boolean; projectDir: string; termDir: string; webUrl: string; layouts: string[]; layout: string; saved: Layout[]; display: 'here' | 'external'; allow: Partial<Record<AppKey, boolean>>; sound: 'keep' | 'silent' | 'allowed'; previews: 'keep' | 'hide' | 'show'; focus: 'keep' | 'on' | 'off'; focusMin: number; breakEvery: number; colls: string[]; docs: string[] }   // plus the source's remaining fields
type World = { current: SpaceId; sets: Record<SpaceId, Win[]>; installed: (app: AppId) => boolean; folderOk: (path: string) => boolean; spaces: typeof SPACES; display: boolean; rules: Rules; focus: boolean; focusMin: number; brk: number; notifyOn: boolean }
type Item = { key: string; kind: 'space' | 'open' | 'layout' | 'doc' | 'setting'; title: string; detail: string; step: 1 | 2 | 3; op: unknown; on: boolean }
type Plan = { mode: Mode; target: SpaceId; items: Item[]; blocked: Blocked[]; notes: Note[]; already: string[]; hidden: string[] }
defaultData(guest?: boolean): ModesData            // modeDefault
plan(d: ModesData, w: World, id: string, source: 'config' | 'memory', skip: Record<string, boolean>, layoutId?: string | null): Plan | null   // modePlan
check(d: ModesData, draft: Mode): string          // modeCheck: '' when valid
hintFor(space: SpaceId): Hint | null              // modeHintFor
memoryOf(mode: Mode, snap: Snap): Remembered      // modeMemoryOf
parseModes(raw: string | null): ModesData | null; serializeModes(d: ModesData): string
```

- [ ] **Step 1:** Port `modeSeeds`, `modeRoles`, `modeSpaces`, `modeLayouts` and `modeDefault` into `fixtures.ts` unchanged (minus `agent`, per Rulings).
- [ ] **Step 2: Tests first** in `engine.test.ts`: `plan` for Developer from a bare desktop lists the source's items in step order 1, 2, 3; an uninstalled `x-libreoffice` role yields a `blocked` entry with act `store` and no `open:` item; `folderOk` false yields a blocked "Folder not accessible"; `Meeting` while Focus is already on with the same minutes yields no focus item; a mode whose `space` is the unavailable `archive` blocks and keeps the current space; `skip[key]` sets `on:false` without removing the item; `check` rejects empty, duplicate (case-insensitive) and 41-character names; `parseModes` returns null for bad JSON, wrong version, and drops a mode that names an unknown space or a path with `..`, never throws.
- [ ] **Step 3:** Implement `engine.ts` as pure functions; `plan` ports `modePlan` (lines 1309-1387) with `World` in place of `this.S()`.
- [ ] **Step 4:** Run `npx vitest run src/features/modes`; expect pass. Gate. Commit `feat: modes data and rules`.

### Task 2: Store

**Files:** Create `features/modes/store.ts`, `store.test.ts`.

**Interfaces (Consumes):** Task 1; `useSoftware` (installed apps), `useMemory`/`canRead`, `useNotify.setRule/setFocus`, `useQuick`, `useShell` (`open`, `minimize`, `focus`, windows by space, `say`), `useHistory.record`, `useSession` phases, `appScheduler`.
**Produces:** `useModes` with
```ts
review(id: string, o?: { source?: 'config' | 'memory'; layout?: string }): void   // opens review, changes nothing
toggle(key: string): void; skipAll(off: boolean): void; setSource(s: 'config' | 'memory'): void; pickLayout(id: string): void
apply(): void; stop(): void; resume(): void; abandon(undo: boolean): void; undo(): void
quickSwitch(id: string): void                    // settings only, as "Switch" on a suggestion
newDraft(): void; editMode(id: string, step?: number): void; field(k: string, v: unknown): void; capture(): void; save(): void; discard(): void; duplicate(id: string): void; askDelete(id: string): void; cancelDelete(): void; remove(id: string): void; reset(id: string): void; forget(id: string): void
hint(space: SpaceId): void; hintPreview(): void; hintSwitch(): void; hintDismiss(): void; hintNever(): void; setSuggest(on: boolean): void; restoreHint(key: string): void
simMeeting(): void; simBreak(): void; present(on: boolean): void
visit(): void; leave(): void; idle(): void; load(scene: string | null): void; reset(): void
```
Run state: `run: null | { id; items; at; state: 'running' | 'interrupted' | 'done'; before: Snap; skipped: string[] }`.

- [ ] **Step 1: Tests first** in `store.test.ts` (manual scheduler): `review` then `toggle`, `stop` and closing leave windows, prefs and workspace deep-equal to before; `apply` runs one item per step and ends `done` with one History entry `Switched to Developer mode` that is undoable; `stop` then `resume` finishes; locking (session phase change) mid-run sets `interrupted` and no step runs afterwards; `undo` restores settings and window frames but leaves opened apps open; a second `apply` while a run is not done reopens the review instead; `undo` for anything but the latest switch is refused with a toast; deleting the active custom mode clears `active` and a later `undo` does not crash; guest and safe `visit()` start with no active mode, save nothing, and `leave()` returns the person's own data; `mosaic.modes.v1` is written only after a change and never by a scene.
- [ ] **Step 2:** Implement the store. Port `modeApply`, `modeStep`, `modeDo`, `modeFinish`, `modeUndo`, `modeIdle`, `modeSnap` (lines 1388-1453) and the `modeAct` cases (1487-1542). Effects on other stores go through small functions at the top of the file, so the engine stays pure. Nothing is closed: windows not in the layout are minimised.
- [ ] **Step 3:** Register `visit`/`leave`/`idle`/`reset` where `useMemory` is called in `session/store.ts` (lines ~74-88, 165-198) and in Settings "Reset demo data".
- [ ] **Step 4:** Run the store tests; gate. Commit `feat: modes store, run and undo`.

### Task 3: Review and switcher layers

**Files:** Create `layers/ModeReview.tsx`, `ModeSwitch.tsx` (+ css); modify `store/shell.ts` and `shell/scenes.ts` (layer union gains `'modereview' | 'modeswitch'`), `shell/DesktopEvents.tsx` (Ctrl Alt M), `layers/Layer.tsx`.

**Interfaces (Consumes):** `useModes` from Task 2.

- [ ] **Step 1:** Port `ModeReview`/`ModePreview` and `ModeSwitch` markup. The review lists items grouped by step with a switch each, blocked items with their fix button (`Open in Software Center`, `Review in Memory`, `Choose a workspace`, `Simulate connecting it`), notes, layout picker, "Use how I left it" source toggle, Apply, Stop, Resume, and the running, done and interrupted states. "Simulated" is visible. Escape closes it; closing never applies.
- [ ] **Step 2: Tests:** component test that Escape and backdrop click call no `apply`; Ctrl Alt M toggles the switcher; a blocked row's button opens its target and closes the review; the focus returns to the opener.
- [ ] **Step 3:** Implement; gate. Commit `feat: mode review and switcher layers`.

### Task 4: Modes window, builder, Git and Logs

**Files:** Create `apps/modes/*`, `apps/git/App.tsx`, `apps/logs/App.tsx`; modify `shell/types.ts` (`AppId` adds `'modes' | 'git' | 'logs'`), the window registry, `shell/Spine.tsx` (remove `phase: 4` on Modes), `layers/launcherApps.ts`.

- [ ] **Step 1:** Port `AppModes`, `ModeHome`, `ModeEditor`, `ModeSuggest` pages: list with Active, Suggested and recent tags, mode home with "Switch" (opens the review), edit, duplicate, reset, "Forget how I left it"; builder in the source's steps with `check` errors shown; Suggestions page with the toggle, "never suggest" list and Restore, and the two simulate buttons labelled simulated. Subscribe by slice so one change does not re-render all pages.
- [ ] **Step 2:** `git` and `logs` open labelled placeholder windows ("Sample changes, simulated") using the source's titles and sizes (`Desktop.dc.html` lines 271, 280).
- [ ] **Step 3: Tests:** builder cannot save an empty or duplicate name and shows why; deleting a custom mode asks first and says it cannot be restored; built-in modes have no Delete.
- [ ] **Step 4:** Gate. Commit `feat: modes window, builder, git and logs windows`.

### Task 5: Suggestions, meeting state, integrations

**Files:** Create `panels/ModeCard.tsx`; modify `panels/Quick.tsx` (line 112 "Switch mode" opens the switcher), `panels/OfferCard.tsx`, `features/notify/store.ts` (`offer`), `apps/settings/App.tsx` and `sections.ts` ("Modes" section), the Spine presenting indicator, the notify focus text.

- [ ] **Step 1:** `ModeCard` appears only when suggestions are on, no layer or panel is open, Focus is off, and the hint's mode is not already active; it auto-hides after 20 s and offers Preview, Switch (settings only), Not now, Never for this. It takes no focus and never applies by itself.
- [ ] **Step 2:** Workspace change calls `useModes.hint(space)`. `present(true)` (Meeting) shows the Presenting state of the `modeMeeting` scene and hides previews.
- [ ] **Step 3: Tests:** the card never appears during Focus; Not now hides it for that workspace only; Never adds to the list and Restore removes it; "Switch" changes no window; `OfferCard` shows the real mode's allow text.
- [ ] **Step 4:** Settings "Modes" section: suggestions toggle, never list, "Reset modes" (confirmed), simulated label. Gate. Commit `feat: mode suggestions, meeting state, integrations`.

### Task 6: Scenes and README

**Files:** Modify `shell/scenes.ts`, `app/page.tsx`, `README.md`.

- [ ] **Step 1:** Scenes `modes modeReview modeBuilder modeSwitcher modeSuggest modeSuggestions modeMeeting` set the state the source's `load` lines 1290-1296 set; scenes save nothing. Remove the "Not built yet (Phase 4)" text for modes.
- [ ] **Step 2:** README "Phase 4c: Adaptive Modes (simulated)": scenes, saved key `mosaic.modes.v1`, what is not real (apps, drives and displays are sample, the layouts only move sample windows, break reminders are simulated, no agent role until Phase 5).
- [ ] **Step 3:** Gate. Commit `feat: mode scenes and README`.

### Task 7: Acceptance

**Files:** Create `e2e/phase4c.spec.ts`.

- [ ] **Step 1:** Add: one keyboard-only run (Spine, Modes, Study, review, toggle one item off, Apply, Undo); axe on all seven scenes in dark and light; both Reduce settings during a run; Review Focus 1 to 5 each as a test; guest and safe startup show no active mode and write nothing; Ctrl Alt M opens the switcher and Escape closes it without applying.
- [ ] **Step 2:** Full gate including build and e2e (`--workers=2`); fix what does not pass.
- [ ] **Step 3:** Commit `test: phase 4c acceptance`.

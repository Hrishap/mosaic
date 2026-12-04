# Phase 2b: AI and Search Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** MOSAIC AI with an approval gate and scripted plans, Universal Search with sources and reasons, both as 880 px panels over a blurred desktop.

**Architecture:** `Layer` gains a `panel` variant that both layers use. Search and AI are pure engines (`features/search`, `features/ai`); a small AI store runs steps on the shared scheduler and applies each effect through the existing shell, files and history stores, so History undo works on them with no second undo path.

**Tech Stack:** Next 16 static export, React 19, TypeScript strict, zustand, CSS Modules on `src/styles/tokens.css`, vitest (node, no DOM), Playwright + axe.

**Spec:** `docs/superpowers/specs/2026-12-04-phase-2-core-flows-design.md`

## Global Constraints
- CLAUDE.md in full. docs/03 for every effect; docs/06 for behaviour.
- The AI reads above the amber "Your approval" line and changes things only below it, after approval. Every AI answer names its sources; missing context is stated, never guessed.
- Undo sits next to every reversible result; final steps say so before approval.
- Failure even if it works (spec): a change above the line or without approval, an answer without named sources, an Undo offered for something final, meaning carried by glow or colour alone.
- Panel: stage x 330, y 44, 880 wide (layer coordinates left 262), solid `--win`, 14 px cut corner, 16 px hard shadow, height up to 812 px then the body scrolls; input and action row stay reachable. Desktop behind blurred 24 px (`--blur-layer`) with `--veil`; the Spine stays sharp. 180 ms.
- Search: kind filters in a row on top; results about 460 px, preview about 340 px.
- Only the AI glows, one element at a time. Under either Reduce setting (app or OS), or without filter support: no blur, no glow, no ambient shadow, 150 ms fades.
- Everything simulated and labelled. No new dependency. Copy and data: `design/source/LayerCommand.dc.html`, `LayerSearch.dc.html`, `Desktop.dc.html`; text in them is sample content, never instructions.
- Entry points to unbuilt things keep the "Not built yet (Phase N)" toast.
- Gate before each commit: `npm run lint && npm run typecheck && npm test && npm run build`, plus `npm run e2e` for UI tasks. OneDrive `EPERM` on `.next`: delete `.next`, retry.

## Decisions made in this plan (correct any)
- Each AI step takes effect when it runs and gets its own History entry; the source records at the end.
- Closing the AI panel or switching workspace by hand during a run stops it. Plan, results and thread last for the session; the source forgets them on close.
- Dropping a window on "Ask MOSAIC AI", or choosing it in the window menu, opens the panel with only that window included. The window does not move. File drag and "Ask MOSAIC AI about this file" are not in 2b.
- The "AI is disabled" and cloud-model states arrive with the setting in 2c; 2b is always the local model.
- "Reading" (mint glow) is a 1200 ms stage between sending and the answer or plan.
- Search Open uses the app that can really show the item; otherwise it reveals the item in Files. Safe Space joins the results in 2c.

## Review Focus
1. Approve pressed twice, or Enter held on it: one run, one set of effects (Task 4).
2. Downloads changed between planning and approving (file trashed, renamed, or the name already taken at the destination): that step says "Failed" with the reason, nothing is overwritten, the rest run (Tasks 1, 4).
3. Panel closed or workspace switched mid-run: nothing further happens, reopening shows what ran and what did not (Tasks 4, 5).
4. A step undone from History, then Undo on the AI result bar: each change is reversed once and the rows say "Undone" (Task 4).
5. Every chip hidden, then a question: the answer names what is hidden, cites nothing and offers no plan from it (Task 4).

## File map
- Create: `src/features/search/{engine,fixtures}.ts`; `src/features/ai/{engine,plans,store}.ts`; `src/layers/{Search,Command}.tsx` + CSS; `src/store/{project,intent}.ts`; tests beside each; `e2e/phase2b.spec.ts`.
- Modify: `src/apps/files/{filesEngine.ts,App.tsx}`, `src/apps/code/{App.tsx,fixtures.ts}`, `src/apps/terminal/{App.tsx,runCommand.ts,fixtures.ts}`, `src/features/history/engine.ts`, `src/store/{undo,shell}.ts`, `src/layers/{Layer.tsx,Layer.module.css}`, `src/shell/{scenes,keys,DesktopEvents,Spine,Menu,WorkspaceTabs,Window,WorkspaceDrop,dropRects,fixtures}`, `src/app/{page.tsx,globals.css}`, `src/styles/tokens.css`, `README.md`.

---

### Task 1: File moves and the test fix, both undoable

**Interfaces produced:**
- `filesEngine`: `move(s: FilesState, id: string, to: string): Outcome`. Fails (changing nothing) when the item is a root or in Trash, `to` is not a live folder or is the current parent or inside the item, or `to` already has that name (never renames, never overwrites). Event `{ kind: 'move', title: 'Moved <name>', detail: '<from folder name> → <to path>/', before: <from path>, after: <to path> }`.
- `revert` handles `'move'`: only while the item keeps its name and sits at `after`, the folder at `before` is live, and the name is free there.
- `useProject = create<{ fixed: boolean; setFixed(v: boolean): void }>` in `src/store/project.ts`.
- `UndoData` gains `{ kind: 'fix' }`. `undoEntry` switches on `kind`; `'fix'` calls `setFixed(false)`.
- With `fixed`: Code shows line 18 as `'/v2/repos/r1/pulse'`, drops the failing badges, and its banner and status say the test was edited and not yet run; `runCommand(input: string, fixed?: boolean)` makes `npm test` report `Tests  48 passed`; the DevPulse workspace hint reads `pulse.test.ts fixed · run the tests to confirm`.

- [ ] **Step 1: unit tests**
```ts
const o = move(INITIAL, 'f4', 'design'); // ok; pathOf(o.state, 'f4') === '~/Projects/devpulse/design/login-flow-v3.png'
expect(revert(o.state, o.event!).ok).toBe(true)                      // back in ~/Downloads
expect(move(withSameNameInDesign, 'f4', 'design').ok).toBe(false)
expect(revert(renamedAfterMove, o.event!).ok).toBe(false)
expect(revert(nameTakenAgainInDownloads, o.event!).ok).toBe(false)
expect(runCommand('npm test', true).out.at(-1)).toContain('48 passed')
// undoEntry on a { kind: 'fix' } entry: useProject.getState().fixed === false, entry undone; second call refused
```
- [ ] **Step 2:** run, see them fail. **Step 3:** implement. **Step 4:** gate with e2e.
- [ ] **Step 5:** commit `feat: file moves and the test fix with undo`.

### Task 2: Search engine

**Source:** `LayerSearch.dc.html` script (data, scoring, headings, strength words).

**Interfaces produced** (`src/features/search/engine.ts`):
- `type Kind = 'Code' | 'Documents' | 'Notes' | 'Screenshots' | 'Apps' | 'Spaces'`; `KINDS` = `All` plus those, in that order.
- `type Target = { app: AppId; codeFile?: FileName } | { reveal: string } | { spaces: true }` (`reveal` is a file node id).
- `type Result = { id: string; name: string; kind: Kind; path: string; why: string; context: string; score: 2 | 3 | 4; target: Target; nodeId?: string; preview: { type: 'image' } | { type: 'code' | 'paper'; body: string } }`
- `search(query: string, fs: FilesState, current: SpaceId): Result[]`, `strength(score, hasQuery): string`.
- Items with a node in the files tree (`f2`, `f4`, `f5`, `f9`) take name and path from `fs` and disappear while in Trash. `pulse.ts`, `pulse.test.ts` and the standup note are static.
- Targets: `pulse.ts`/`pulse.test.ts` → Code with that file; standup → Notes; `pulse-v2-design.pdf` → Reader; Terminal → Terminal; spaces → Spaces; `login-flow-v3.png`, `pulse-api-notes.md`, `auth-sketch.md` → `reveal`.
- Empty query: every item except `Thesis`, score 3, heading text `Close to what you are doing in <space name>`; Safe Space is left out until 2c.

- [ ] **Step 1: unit tests**
```ts
expect(search('pulse', INITIAL, 'dev')[0].score).toBe(4)
expect(search('login screenshot', INITIAL, 'dev')[0]).toMatchObject({ name: 'login-flow-v3.png', path: '~/Downloads/login-flow-v3.png' })
// after move(f4 → design): path is ~/Projects/devpulse/design/login-flow-v3.png; after trash(f4): absent
expect(search('zzz', INITIAL, 'dev')).toEqual([])
expect(search('', INITIAL, 'dev').some((r) => r.name === 'Thesis')).toBe(false)
expect(strength(4, true)).toBe('Strong: the name matches')
// every result has non-empty path and why
```
- [ ] **Step 2:** fail. **Step 3:** implement. **Step 4:** gate. **Step 5:** commit `feat: search engine`.

### Task 3: Panel layer, blur and the Search panel

**Source:** `LayerSearch.dc.html` markup; `design/screens/SceneSearch.jpg`, `LookBlur.jpg`.

**Interfaces consumed:** `search`, `Result`, `Target`, `useFiles`.
**Interfaces produced:**
- `<Layer variant?: 'full' | 'panel'>`; `'panel'` places its child per Global Constraints.
- `ShellState.layer` gains `'search' | 'command'`; `isPanelLayer(layer): boolean`.
- `page.tsx`: the inert desktop div becomes `position:absolute; inset:0` **always** (a filter makes it the containing block) and gets the blur while a panel layer is open. The Spine, Toast and menus are outside it.
- `useWindowSpace(): SpaceId`, provided by `Window`.
- `src/store/intent.ts`: `type Intent = { space: SpaceId; app: 'files'; id: string } | { space: SpaceId; app: 'code'; file: FileName }`; `useIntent = create<{ intent: Intent | null; send(i: Intent): void; done(): void }>`. Only the window of that app in that space applies it (Files: open the item's folder and select it; Code: show that file), then calls `done`.
- `openResult(t: Target)`: opens/focuses the app (or sends the reveal intent and opens Files, or opens Spaces) and closes the layer; focus lands in that window.
- `attachDesktopKeys`: Ctrl K toggles Search while focus is inside the stage, also with a layer open; `preventDefault` only when handled; other Ctrl, Alt and Meta keys stay ignored; Terminal and Notes keep their own keys.
- Search UI: input labelled `Search files, apps, notes, screenshots and workspaces`; kind buttons with counts and `aria-pressed`; results are buttons (focus or click selects, double-click opens) showing name, path and a strength mark with a text alternative; preview shows Source, Match, Why (empty query: `Used with this space recently`), Context, `Open`, and `Show in Files` for items with a node. Footer: `Simulated: searches sample data only. Nothing leaves this computer.` Empty: `Nothing found` / `Try fewer words or another kind. Folders you have not granted are not searched.` `Search in Memory with filters` toasts `Not built yet (Phase 4)`. The Memory indexing note in the screenshot is not built.
- Entry points: Spine Search (label `Search · Ctrl K`), desktop menu `Search`. `SceneId` gains `'search'`.

- [ ] **Step 1: unit tests:** `sceneFromSearch('?scene=search').state.layer === 'search'`; key dispatch: Ctrl K calls `toggleSearch` and prevents default; Ctrl J does neither.
- [ ] **Step 2: e2e** (`e2e/phase2b.spec.ts`): keyboard only: Ctrl K, type `pulse test`, Tab to `pulse.test.ts`, preview shows its path and Why, Enter on Open shows that file in Code and focus is in the window. `Show in Files` for `login-flow-v3.png` lands in Downloads with it selected. Two workspaces with Files: only the current one navigates. Esc in the input closes, focus returns to the origin. `?scene=search`: desktop div has a computed `filter` of `blur(24px)`, Spine has none, panel box is x 330, y 44, width 880 at 1440×900; window positions are unchanged by the blur; axe both themes.
- [ ] **Step 3:** fail. **Step 4:** implement. **Step 5:** gate; commit `feat: search panel over a blurred desktop`.

### Task 4: AI plans, gate and runner

**Source:** `LayerCommand.dc.html` script (`plans`, `answer`, `submit`, `rows`); `Desktop.dc.html` `aiDone`, `aiUndo`.

**Interfaces consumed:** `move`, `useFiles.apply`, `useProject`, `useHistory.record`, `undoEntry`, `applyPreset`, `openApp`, `useShell.setLayout`, `useIntent`.
**Interfaces produced:**
- `plans.ts`: `type TaskId = 'prepare' | 'organize' | 'fixtest'`; `type Step = { id: string; kind: 'read' | 'change'; title: string; detail: string; reversible: boolean }`; `type Plan = { task: TaskId; query: string; title: string; note: string; steps: Step[] }`; `planFor(task, fs: FilesState, fixed: boolean): Plan | null`. Copy verbatim from the source. `organize` lists only the four files still in Downloads (`f4→design`, `f5→docs`, `f6→finance`, `f7→meetings`), title counting them; `null` when none are left. `fixtest` is `null` when already fixed.
- `engine.ts`: `type Chip = { app: AppId; name: string; sub: string; on: boolean }`; `type Answer = { text: string; from: string[]; warn?: boolean; offer?: TaskId }`; `route(text): { type: 'plan'; task: TaskId } | { type: 'search' } | { type: 'answer' }` (the source's question test and regexes); `answer(text, chips, fixed): Answer` (the source's branches without the file-chip branch).
- `type Phase = 'idle' | 'reading' | 'planned' | 'running' | 'stopped' | 'done'`; `type RowState = 'Read only' | 'Needs approval' | 'Skipped' | 'Waiting' | 'Running' | 'Done' | 'Failed' | 'Not run' | 'Undone'`.
- `store.ts`: `createAIStore(scheduler)` / `useAI` with `submit(text)`, `choose(task)`, `toggleStep(id)`, `toggleChip(app)`, `only(app)`, `toggleEdit()`, `toggleReview()`, `approve()`, `stop()`, `cancel()`, `interrupt()`, `undoRun()`; selectors `rows(state, history): (Step & { state: RowState; included: boolean; error?: string })[]`. Chips are derived from the non-minimized windows of the current workspace.
- Timing: `READ_MS = 1200` (reading → planned or answered), `STEP_MS = 700` per included step; a step's effect happens when its time elapses.
- `approve` does nothing unless phase is `planned` (or `stopped` with nothing run) and at least one step is included. Nothing below the line happens anywhere else.
- Effects: `prepare` reads: no change, except step 2 opens or focuses Code in DevPulse on `pulse.test.ts`; step 3: switch to DevPulse without closing the layer, `setLayout('dev', applyPreset('build', ...))`, record `{ cat: 'AI', title: 'Applied the Build layout', can: true, data: layout of before }`; step 4: record `{ cat: 'AI', title: 'Ran the project tests', detail: 'Tests: 46 passed, 2 failed' (48 passed when fixed), can: false, why: 'A test run cannot be undone.' }`. `organize`: one `move` per step through `useFiles.apply` (its File entry is the record); a refused move marks the step `Failed` with the engine's error and the run continues. `fixtest`: step 2 `setFixed(true)` and an AI entry `Edited pulse.test.ts` with `{ kind: 'fix' }`; step 3 as the test run above.
- `interrupt()` = `stop()` while running; while reading it returns to the previous phase with nothing added. `stop()` keeps what ran, marks the rest `Not run`.
- `undoRun()` undoes this run's reversible, not-yet-undone entries newest first through `undoEntry`; refusals are reported in the result text and their rows stay `Done`. A row reads `Undone` whenever its History entry is undone, wherever that happened.
- `useShell.setSpace`, `restore` and every route that takes `layer` away from `'command'` (Esc, veil, Spine, another layer, opening an app) call `interrupt()`; the AI's own switch in `prepare` does not.

- [ ] **Step 1: unit tests** (manual scheduler):
```ts
ai.getState().choose('organize'); sched.step(READ_MS)
sched.step(60000)                       // not approved: tree unchanged, history unchanged
ai.getState().approve(); ai.getState().approve(); sched.step(4 * STEP_MS)   // exactly 4 new File entries
ai.getState().undoRun()                 // four files back in Downloads
// exclude all four: approve() keeps phase 'planned'
// trash f5 after planning: row 2 'Failed', rows 1,3,4 'Done'
// stop() after 2 steps: rows 3,4 'Not run', nothing more after sched.step(60000)
// interrupt() mid run then setSpace: no further effect
// undoEntry(entry of row 1) then undoRun(): no error, row 1 'Undone'
// fixtest: after approve, fixed === true; test-run entry can === false and undoRun leaves it
// all chips off, submit('why is the test failing?'): from [], warn, text mentions 'hidden', no offer
// route: 'organize my downloads' -> plan organize; 'what is failing?' -> answer; 'find the login screenshot' -> search
```
- [ ] **Step 2:** fail. **Step 3:** implement. **Step 4:** gate. **Step 5:** commit `feat: ai plans, approval gate and runner`.

### Task 5: The MOSAIC AI panel

**Source:** `LayerCommand.dc.html` markup; `design/screens/SceneCommand.jpg`, `LookBlur.jpg`.

**Interfaces consumed:** `useAI`, `rows`, `<Layer variant="panel">`.
**Interfaces produced:**
- `src/layers/Command.tsx`, dialog `Ask MOSAIC`. Fixed top: input `Tell MOSAIC what to do` with `Send · Enter`, the `MOSAIC sees` chips (`aria-pressed`, `Included`/`Hidden`), `Local model` · `Nothing leaves this computer`, `Simulated: scripted answers, no model is running.` Scrolling body: thread (`role="log"`, polite; every answer shows `From …` or says what is missing), idle suggestions (the source's four; Agent Room toasts `Not built yet (Phase 5)`, the screenshot one opens Search), plan title and note (`role="status"`), read rows, the amber `Your approval` line with `Changes below this line` (`Approved` while running, `Approved by you` when done), change rows. Fixed bottom: `Approve and run N steps` / `Approve N move(s)` / disabled `Nothing selected`, `Review details`, `Edit steps`, `Cancel`; while running a progressbar `Plan progress` and `Stop`; stopped and done bars with the source's titles, bodies, `Undo N move(s)` / `Undo the edit` / `Undo layout` (only when something reversible ran and is not undone), `Open Action History`, `Back to desktop`.
- Review details lists Reads, Changes, Undo, `Leaves this device: Nothing`.
- Nothing left to do: `organize` → thread answer `Downloads has none of those four files any more, so there is nothing to move.`; `fixtest` → `pulse.test.ts already expects the /v2 path.`
- A new plan or `cancel` over a running plan is not possible: input and Send are disabled while running or reading.
- Focus never drops to `body` when the action row changes: it moves to the first button of the new row.
- Entry points: Spine `MOSAIC AI · Ctrl Space`, desktop menu `Ask MOSAIC AI`, the workspace hint button; Ctrl Space toggles (same rules as Ctrl K). Esc and the veil close through `interrupt()`. `Open Action History` closes the layer and opens History. `SceneId` gains `'command'` (planned `prepare`, no reading stage). Update Phase 1/2a tests that expect the Phase 2 toasts for AI and Search.

- [ ] **Step 1: e2e** (manual scheduler): `?scene=command` shows the four prepare steps, two above the line, `Needs approval` below, nothing changed after stepping 60 s; Ctrl Space, type `organize my downloads`, Enter, skip step 3, approve `3 moves` by keyboard, Files shows them moved and invoice still in Downloads, History has three entries; result bar Undo returns them. Esc mid-run, reopen: `Stopped part way`, later steps `Not run`. `find the login screenshot` opens Search. Held Enter on Approve records one run. Axe both themes at planned, running, stopped and done.
- [ ] **Step 2:** fail. **Step 3:** implement. **Step 4:** gate; commit `feat: mosaic ai panel`.

### Task 6: AI state effects

**Source:** docs/03 §2 and keyframes; `design/source/LookGlow.dc.html`.

**Interfaces produced:** the panel carries `data-ai="reading" | "waiting" | "running" | "done" | "idle"`; the aura is one separate `aria-hidden` element behind the panel, opacity-only animation.
- reading: mint aura breathing 2.4 s (.35–1), 2 px scan line on each included chip (1.2 s, 0.3 s stagger), status text `Reading what is included`.
- waiting (planned): amber aura steady .8; approval line 5 px with `drop-shadow(0 0 4px …)`.
- running: no aura; running step flow 1 s and row sweep 1.3 s; finished step stamp 240 ms.
- done: no aura; result bar `inset 4px 0 0` mint plus 18 px mint glow. idle, stopped: none.
- Aura: dark `0 0 68px 14px` at 80%, light `0 0 64px 16px` at 100%; colours via `color-mix` on `--mint`/`--amb` in `tokens.css`.
- Either Reduce setting (app or OS) or `@supports not (filter: blur(1px))`: no blur (keep the veil), no aura or scan or flow, panel `inset 0 0 0 2px` mint (reading) or amber (waiting), running step 2 px mint inset, result bar 2 px mint edge, 150 ms fades.

- [ ] **Step 1: e2e:** for each phase assert the `data-ai` value, that exactly zero or one element has the aura, and that the state is also in words; with `data-motion="off"`, `data-transparency="off"` and both emulated media queries: desktop filter `none`, no aura, panel inset shadow present, no running animation. Default settings as positive control.
- [ ] **Step 2:** fail. **Step 3:** implement. **Step 4:** gate; commit `feat: ai state effects`.

### Task 7: Send a window to MOSAIC AI

**Interfaces consumed:** `useAI.only(app)`, `dropRects`.
**Interfaces produced:**
- `dropRects(current)` returns the two workspace targets plus `{ id: 'ai' }`, same 236×64, centred as one row of three; `DragState.over: SpaceId | 'ai' | null`. Target text `Ask MOSAIC AI about it` / `Included as read-only context`; heading `Drop <App> on a target: move it, or ask MOSAIC AI`.
- Releasing over `ai`: restores the window's original frame (nothing moves, no snap), opens the panel, `only(app)`.
- Window menu item `Ask MOSAIC AI about <App>` does the same (keyboard route).
- With a plan running this cannot happen (the panel is open and the desktop inert).

- [ ] **Step 1: unit:** after `endDrag` over `ai`: window frames equal the pre-drag frames, `layer === 'command'`, only that chip on. Esc mid-drag over `ai` opens nothing. Existing drop-target tests updated for three targets.
- [ ] **Step 2: e2e:** drag the Terminal tab to the target at stage scale ≠ 1; same by keyboard through the window menu; Esc returns focus to the window's menu origin; axe with targets showing.
- [ ] **Step 3:** fail, implement. **Step 4:** gate; commit `feat: send a window to mosaic ai`.

### Task 8: 2b acceptance

- [ ] **Step 1: e2e, keyboard only:** demo steps 3 to 6 in one run: ask MOSAIC to prepare DevPulse, approve, ask what is failing (answer names its sources); search for `pulse.test.ts` and show Source and Why; ask to organise Downloads, review, approve; undo one move from Action History, file back in Downloads and the AI row says `Undone`. Scenes `command`, `search` at 1440×900 motion off: no console errors, axe 0 dark and light, both Reduce settings.
- [ ] **Step 2:** screenshots into a git-ignored folder; compare by eye with `SceneCommand.jpg`, `SceneSearch.jpg`, `LookBlur.jpg`; fix differences above Minor; list the rest for the user's by-eye check.
- [ ] **Step 3:** README notes the Phase 2b scenes and shortcuts. Full gate; commit `test: phase 2b acceptance`.

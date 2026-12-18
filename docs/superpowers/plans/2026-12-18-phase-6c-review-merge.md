# Phase 6c: Review and merge Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A finished or stopped room can be reviewed file by file, its conflicts resolved, its tests read, its merge previewed and confirmed, then summarised, saved, closed or undone, and the desktop can lay out the room beside the review, editor and terminal.

**Architecture:** Pure review and merge actions in a new `features/rooms/review.ts`, beside the file, test and gate rules already in `engine.ts` (`filesOf`, `testsOf`, `gateOf`). The store gains thin wrappers, one merge timer, notifications and History, following `act` in `features/rooms/store.ts`. Each tab is one file under `apps/room/`. The pop-out review is a new window `roomrev` that shows the open room's review.

**Tech Stack:** Next.js 16, React 19, TypeScript strict, Zustand 5, CSS modules, Vitest, Playwright with axe. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-17-phase-6-rooms-design.md` (part 6c, "Behaviour to hold", "My calls").

**Source:** `design/source/Desktop.dc.html` (`rmReview`, `rmAct` cases `verdict pick saveManual acceptRest preview ack confirmBox back merge saveSummary closeRoom arrange popReview`, `rmFinishMerge`, `rmScene`, preset `roomdesk`), `RoomReview`, `RoomConflict`, `RoomTests`, `RoomMerge`, `RoomSummary`, `AppRoom`. Screens: `design/screens/SceneRoomReview.jpg`, `SceneReview.jpg`, `SceneRoomConflict.jpg`, `SceneRoomTests.jpg`, `SceneRoomMerge.jpg`, `SceneRoomSummary.jpg`, `SceneRoomDesk.jpg`. Copy is verbatim from these.

## Global Constraints

- Everything simulated, labelled so. No field asks for a password, API key or token.
- Every saved free text (manual edit) passes `looksSecret`; a refused text is never stored, logged or notified. Error copy as in `SECRET`.
- Merge only after: no task working, files exist, no conflict, no file unreviewed, one file accepted, tests passing or "accept the risk" ticked, preview opened, confirmation box ticked, Confirm pressed. Gestures, timers and background events never confirm.
- Changing any decision, pick, manual edit or the risk box discards the merge preview (`merge.stage 'none'`, `ok false`).
- A closed room is read-only; a merged room is read-only except Undo merge. A stopped room can still be reviewed and merged.
- Timers: the simulated merge takes 2200 ms. Only one pending merge per room.
- Tokens only through CSS variables, both themes; radius 0; state never by colour alone (every file state has a word); real buttons and inputs; visible focus; Reduce motion and transparency work.
- Scenes, guest and safe startup write nothing, notify nothing and start no timer.
- Gate per task: `npx eslint --ignore-pattern ".claude/**" && npm run typecheck && npm test`. One commit per task; e2e in the last task.

## Review Focus

- Conflict resolved by a manual edit that still has `<<<<<<<`, `=======` or `>>>>>>>` at a line start, or is empty or whitespace: refused with the source's message, nothing saved.
- A pick that names a task which was since retried or reassigned (so it no longer proposes that file): the file returns to "Conflict unresolved", not to a stale chosen version.
- Reload or sign out while the merge is running (`stage 'merging'`): the room comes back at the preview with the box unticked; nothing was merged and no timer fires afterwards, into either data set (guest visit included).
- Merge fails (demo control): decisions are kept, the room stays reviewable, History and a notification say nothing changed, and Confirm can be tried again after ticking the box again.
- Undo merge on a room that was closed after merging: reopens it at review with decisions kept; a second Undo is not offered.
- Rejecting every file: gate says nothing accepted; Preview is not offered.

---

### Task 1: Review and merge actions

**Files:** create `src/features/rooms/review.ts`, `review.test.ts`; modify `src/features/rooms/engine.ts` (types, `parseRooms`, `serializeRooms`).

**Interfaces:**
- Consumes: `Room`, `RoomFile`, `ReviewState`, `Project`, `filesOf`, `testsOf`, `gateOf`, `addEvent`, `stopRoom`, `OPEN_STATES` from `engine.ts`; `looksSecret`, `SECRET` as used in `actions.ts`; `type Out = Room | { error: string }` from `actions.ts`.
- Produces (all pure, `projects: Record<string, Project>` first where files are read):
  - Engine type changes: `Room.closed?: boolean`; `Room.merge.fail?: boolean`; `Room.merge.stage` unchanged. `parseRooms` accepts both, and turns a saved `stage 'merging'` into `'preview'` with `ok false`.
  - `setVerdict(projects, r, path, state: 'accepted' | 'rejected' | 'changes' | 'none'): Out`
  - `pickVersion(projects, r, path, pick: string | null): Out` (null reopens: state `'open'`, pick null)
  - `saveManual(projects, r, path, text: string): Out`
  - `acceptRest(projects, r): Out` (files that are `none` and not a conflict only)
  - `setRisk(r): Out` (toggles `merge.ack`, drops the preview)
  - `openPreview(projects, r): Out`, `tickConfirm(r): Out`, `backFromPreview(r): Out`
  - `startMerge(projects, r, fail: boolean): Out` (sets `stage 'merging'`, `fail`, `snapshot: 'pre-merge snapshot of <branch> at <head>'`)
  - `finishMerge(projects, r): Room` (done, or failed, per `merge.fail`; no-op unless `stage 'merging'`)
  - `undoMerge(r): Out` (only for `phase 'merged'`; returns to `'stopped'` if any task is stopped or failed, else `'running'`; clears `closed`; `merge` reset; decisions kept)
  - `saveSummary(r): Room` (toggles `saved`), `closeRoom(r): Room` (running → stops open tasks first; merged stays merged with `closed: true`; else `phase 'closed'`)
  - `unfinishedOf(r): Task[]` (open or stopped or failed tasks, for the preview wording)
  - Event text and error copy verbatim from the source (`You marked <path>: <Word>…`, `Remove the conflict markers before saving.`, `The combined result is empty.`, `Merged <n> accepted files into <branch> (simulated)`, `Merge failed: the base branch moved (simulated)`).

- [ ] **Step 1: Write the failing tests** in `review.test.ts`, using `sampleRooms()` room `r1` (devpulse, three tasks done, one conflict on `src/api/pulse.ts`) with `ALL` gate as in `engine.test.ts`:
  - `a verdict is refused on a merged or closed room`.
  - `any decision change discards the preview` (stage `'preview'`, `ok true` → `'none'`, `false`), for verdict, pick, manual and risk.
  - `a pick of a task that no longer proposes the file returns it to conflict` (retry that task via `actions.retry`, then `filesOf` state `'conflict'`).
  - `saveManual refuses empty text, conflict markers and secrets` with the exact errors; accepts clean text and sets `pick 'manual'`, state `'accepted'`.
  - `acceptRest accepts only unreviewed files without conflict`.
  - `gate order`: for each of `working, empty, conflict, incomplete, nothing, tests, ready` that `openPreview` is refused (error) except `ready`, and for `tests` only after `setRisk`.
  - `startMerge needs the preview and the box` and `a failed merge keeps decisions and stage 'failed'`.
  - `a merge of a stopped room names unfinished tasks` (`unfinishedOf`).
  - `undoMerge restores review with decisions kept, from merged and from merged+closed, and is refused otherwise`.
  - `closeRoom stops open tasks, keeps a merged room merged`.
  - `parseRooms turns a saved merging stage into preview` and rejects an unknown stage.
- [ ] **Step 2: Run** `npx vitest run src/features/rooms/review.test.ts`. Expected: FAIL, module missing.
- [ ] **Step 3: Implement** `review.ts` and the type and parse changes in `engine.ts`. Port `rmReview` once as an internal `decide(projects, r, path, patch)` that every decision function uses; it drops the merge preview.
- [ ] **Step 4: Run** the new tests plus `npx vitest run src/features/rooms`. Expected: PASS.
- [ ] **Step 5: Gate passes; commit** `feat: room review and merge actions`.

### Task 2: Store wiring and scenes

**Files:** modify `src/features/rooms/store.ts`, `store.test.ts`, `src/shell/scenes.ts` (`ROOM_SCENES`), `src/features/notify/engine.ts` (only if `Dest` lacks `file`).

**Interfaces:**
- Consumes: Task 1 functions.
- Produces on the store: `Ui` gains `file: string | null` (the file open in Review) and `manual: string | null` (text being edited, never saved); actions
  `review<K extends keyof Rev>(name: K, ...args: Rev[K]): boolean` where `Rev = { verdict: [path, state]; pick: [path, pick | null]; saveManual: [path, text]; acceptRest: []; risk: []; preview: []; confirmBox: []; back: []; merge: [fail?: boolean]; undoMerge: []; saveSummary: []; closeRoom: [] }`, and `openFile(path: string | null)`.
  `closeRoom` also sets `view: 'list'`.
- `ROOM_SCENES` gains `'review','roomconflict','roomtests','roommerge','roomsummary'`. `sceneState` as in the source `rmScene`: `review` → r1, tab `review`, `file 'src/api/cache.ts'`, r1 review `{cache.ts accepted}`; `roomconflict` → r1, `review`, `file 'src/api/pulse.ts'`; `roomtests` → r1 with every file accepted (pick `t1` on `pulse.ts`, `legacyScore.ts` rejected), tab `tests`; `roommerge` → same with pick `t2` and `merge {stage 'preview'}`, tab `merge`; `roomsummary` → r2, tab `merge`.

- [ ] **Step 1: Write the failing tests** in `store.test.ts` (`make()` helper and `scheduler` already there):
  - `merge: preview, tick, Confirm shows merging, then done after 2200 ms; before that nothing is merged`.
  - `merge needs an explicit Confirm: stepping time with the box ticked but no Confirm never merges`.
  - `a failed merge keeps decisions, records History and notifies; retry after ticking again succeeds`.
  - `reload during merging leaves the preview and no timer` (`load(null)` after `merge`, then `scheduler.step(60_000)`; the room is not merged).
  - `idle, visit and leave cancel a pending merge timer`.
  - `a merge writes History once and notifies 'Merge completed'; Undo merge records History and says it is simulated`.
  - `a refused manual edit stores nothing, logs nothing, notifies nothing` (secret text).
  - `each new scene opens its tab and file, writes nothing and starts no timer` (`it.each` like the live-room scenes test, including `roommerge` stage `'preview'` and `roomsummary` phase `'merged'`).
  - `review actions are refused on a closed room`.
- [ ] **Step 2: Run** `npx vitest run src/features/rooms/store.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the wrappers. `review` runs the matching Task 1 function on the current room, sets `err` on `{ error }`, swaps and persists (`put`), records History and `tell`s as the source does (`rmLog`, `rmNote`: copy verbatim). `merge` calls `startMerge` then `scheduler.after(2200, …)` keyed `merge/<rid>` in the existing `timers` map, so `stopAll`, `halt` and `leave` already cancel it; the callback calls `finishMerge` and records and notifies the result. `openFile` sets `file`. `setTab` and `open` clear `manual`.
- [ ] **Step 4: Run** the store tests and `npx vitest run src/shell`. Expected: PASS.
- [ ] **Step 5: Gate passes; commit** `feat: room review and merge in the store`.

### Task 3: Review tab and conflict resolution

**Files:** create `src/apps/room/Review.tsx`, `Conflict.tsx`; modify `src/apps/room/Room.tsx` (render the tab), `Room.module.css`, `view.ts` (+ `view.test.ts`) for the list sections.

**Interfaces:**
- Consumes: store `review`, `openFile`, `file`, `manual`; `filesOf`; existing `Diff` (`Diff.tsx`).
- Produces: `view.ts` exports `reviewSections(files: RoomFile[]): { title: string; files: RoomFile[] }[]` (Conflicts, Not reviewed, Accepted, Rejected and Needs changes, in that order, empty sections left out) and `reviewTotals(files): string`, both pure and tested in `view.test.ts` against the source's headline and totals wording.

Screen content from `RoomReview` and `RoomConflict`: file list left (grouped, with a word for each state), detail right (diff base → result, who changed it, Accept, Reject, Needs changes), "Accept remaining files without conflicts", a progress bar with a text status. A conflict file shows each agent's version as a choice (radio group), "Edit combined result manually" with a textarea, Save disabled until text changes, and the store's error in an `alert`.

- [ ] **Step 1: Write failing tests**: `view.test.ts` for `reviewSections` ordering and `reviewTotals`; component test `Review.test.tsx` (jsdom, as other apps' tests do) asserting a conflict file lists both agents' versions as radios, that picking one calls `review('pick', …)`, that Save with markers shows `Remove the conflict markers before saving.` and that no `input[type=password]` exists.
- [ ] **Step 2: Run** `npx vitest run src/apps/room`. Expected: FAIL.
- [ ] **Step 3: Implement** both screens and the tab wiring; the Review badge in `Room.tsx` keeps its current counting. State is shown by a word as well as colour.
- [ ] **Step 4: Run** the tests. Expected: PASS. Open `?scene=review` and `?scene=roomconflict` in the browser pane at 1440 by 900 with motion off and compare with the two screenshots; fix differences by severity.
- [ ] **Step 5: Gate passes; commit** `feat: room unified review and conflict resolution`.

### Task 4: Tests tab

**Files:** create `src/apps/room/Tests.tsx`; modify `Room.tsx`, `Room.module.css`.

**Interfaces:**
- Consumes: `testsOf(r, files): Tests`, store `review('risk')`.
- Produces: the Tests tab. Summary counts (passed, failed, skipped, coverage when not null), one row per `Check` with a pass or fail word, the failing check's `out` text and `by` (who to blame), a note that the check is "worked out from the selected files; nothing was run", and a link-button "Go to Review" for a failing file.

- [ ] **Step 1: Write the failing test** `Tests.test.tsx`: with r1 and `src/api/pulse.ts` pick `t1`, the failing `pulse · requests the pulse` row shows its `out` text and "Fail"; with pick `t2` all rows pass; before any file is accepted the base-branch result shows.
- [ ] **Step 2: Run** it. Expected: FAIL.
- [ ] **Step 3: Implement** `Tests.tsx` from `RoomTests.dc.html`.
- [ ] **Step 4: Run** the test. Expected: PASS. Compare `?scene=roomtests` with `SceneRoomTests.jpg`.
- [ ] **Step 5: Gate passes; commit** `feat: room test results tab`.

### Task 5: Integration tab and summary

**Files:** create `src/apps/room/Merge.tsx`, `Summary.tsx`; modify `Room.tsx`, `Room.module.css`, `src/apps/hub/Rooms.tsx` only if its "Not built" text for merged rooms remains.

**Interfaces:**
- Consumes: store `review('preview' | 'risk' | 'confirmBox' | 'back' | 'merge' | 'undoMerge' | 'saveSummary' | 'closeRoom')`, `gateOf`, `reviewWord`, `unfinishedOf`.
- Produces: `Merge.tsx` renders one of: the blocked reason for each `GateReason` (copy from `RoomMerge`), the "accept the risk" checkbox when the gate is `tests`, the preview (files added, changed, deleted, unfinished tasks named for a stopped room, the pre-merge snapshot wording, "irreversible" statement before Confirm per docs/06), the confirmation checkbox and the Confirm button, a merging status (`role="status"`), the failed state with its message and retry, and for a merged room `Summary.tsx`. `Summary.tsx`: counts, files integrated, snapshot line, "Undo merge" (confirmation inside the page), "Save summary", "Close room"; the whole page says "simulated". A "Merge fails (demo)" control is shown beside Confirm and labelled as a demo control.

- [ ] **Step 1: Write the failing tests** `Merge.test.tsx`: Confirm disabled until the box is ticked; the risk checkbox appears only for failing tests and its absence blocks Preview; Preview is not offered while a conflict is unresolved or nothing is accepted; a stopped room's preview lists its unfinished tasks; after merge the Summary shows Undo merge, and a closed merged room shows Undo merge once only.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement** both from `RoomMerge.dc.html` and `RoomSummary.dc.html`. Focus moves to the preview heading when it opens and to the status text when merge ends.
- [ ] **Step 4: Run** the tests. Expected: PASS. Compare `?scene=roommerge` and `?scene=roomsummary` with their screenshots.
- [ ] **Step 5: Gate passes; commit** `feat: room merge, summary and undo`.

### Task 6: Pop-out review and the room desktop layout

**Files:** create `src/apps/room/PopReview.tsx`; modify `src/shell/types.ts` (`AppId`), `src/shell/apps.ts` (entry `roomrev`, add to `AI_BLIND`), `src/shell/appBody.tsx`, `src/shell/engine.ts` (`applyPreset` kind `'roomdesk'`), `src/shell/ArrangePanel.tsx` only if presets are listed there, `src/shell/scenes.ts` (scene `roomdesk`), `src/apps/room/Room.tsx` (Arrange and Pop out buttons), shell tests.

**Interfaces:**
- Consumes: `Review` component from Task 3; `useShell.getState().open('roomrev')` and `applyPreset`.
- Produces: `applyPreset('roomdesk', wins)` with the places from the source: `room [16,16,780,548,4]`, `roomrev [808,16,548,600,3]`, `code [16,576,780,308,2]`, `term [808,628,548,256,1]`. `roomrev` shows "This window shows data from the desktop." when no room is open. Room header buttons "Pop out review" and "Arrange for review" (the latter moves the tab off `review` to `overview`, as the source does). Scene `roomdesk` opens room `r6` on Overview with that layout (a `ROOM_SCENES` member; its `sceneState` is the same as `room`).

- [ ] **Step 1: Write the failing tests**: `engine.test.ts` that `applyPreset('roomdesk', …)` places exactly those four windows at those boxes and minimises the rest and creates missing ones; `scenes.test.ts` that `roomdesk` yields four visible windows; `PopReview` test that it shows the placeholder without a room and the same file list with one.
- [ ] **Step 2: Run** `npx vitest run src/shell src/apps/room`. Expected: FAIL.
- [ ] **Step 3: Implement.** Keep one window node per app: opening `roomrev` twice focuses the existing one.
- [ ] **Step 4: Run** the tests. Expected: PASS. Compare `?scene=roomdesk` with `SceneRoomDesk.jpg`.
- [ ] **Step 5: Gate passes; commit** `feat: pop-out room review and room desktop layout`.

### Task 7: End to end, accessibility, phase check

**Files:** create `e2e/phase6c.spec.ts`; modify `e2e/scenes.spec.ts` only if it lists scenes; `docs/prototype-notes.md` (6c limits); remove the last "Phase 6" not-built strings (`grep -rn "Phase 6" src`).

- [ ] **Step 1: Write the specs** (pattern of `e2e/phase6b.spec.ts`):
  - Scenes `review roomconflict roomtests roommerge roomsummary roomdesk` each show their distinctive text (e.g. `Merge preview`, `Undo merge`) and pass axe in dark and light, with Reduce motion and Reduce transparency on.
  - `keyboard only: start a room, run it, approve, review every file, resolve the conflict, preview, tick, Confirm, undo merge` using the manual scheduler (`__scheduler.step`); Enter on Confirm without the box ticked does nothing.
  - `no password input anywhere in the room window` on every tab.
  - `merge fails (demo) keeps decisions`.
- [ ] **Step 2: Run** `npx playwright test e2e/phase6c.spec.ts`. Fix what fails.
- [ ] **Step 3: Run everything:** `npx eslint --ignore-pattern ".claude/**" && npm run typecheck && npm test && npx playwright test`. Expected: all pass; report any failure verbatim.
- [ ] **Step 4: Commit** `test: phase 6c scenes` . Then the final whole-branch review and the PR, as for 6a and 6b.

---

## Self-review

- **Spec coverage:** unified review, conflict resolution and manual edit (Tasks 1, 3); tests (4); merge gate, preview, confirm, failure demo, summary, undo, save, close (1, 2, 5); desktop layout and pop-out (6); secret check, reload, stopped and closed rooms, persistence (1, 2); scenes `review roomconflict roomtests roommerge roomsummary roomdesk`, keyboard run, axe, no password input (7). The spec's "replace every Not built yet (Phase 6)" is the grep in Task 7.
- **Types:** `Out`, `setVerdict`, `pickVersion`, `saveManual`, `acceptRest`, `setRisk`, `openPreview`, `tickConfirm`, `backFromPreview`, `startMerge`, `finishMerge`, `undoMerge`, `saveSummary`, `closeRoom`, `unfinishedOf` are defined in Task 1 and used with the same names in Tasks 2, 3 and 5. Store names (`review`, `openFile`, `file`, `manual`) are defined in Task 2.
- **Open calls I made:** the merge timer reuses the store's `timers` map; undo restores `'stopped'` when any task is stopped or failed; a failed merge keeps the box unticked so a retry needs a fresh tick.

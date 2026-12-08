# Phase 4a: Software Center Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A simulated Software Center (discover, review, install, update, uninstall, permissions, sources, pins) with its seven scenes.

**Architecture:** Pure rules in `features/software/engine.ts`, one zustand store for timers, history, notifications and persistence, and a window app that only renders and dispatches. Each catalogue entry becomes a window id `x-<id>` that opens a labelled placeholder.

**Tech Stack:** Next.js static export, React, TypeScript strict, zustand, CSS Modules, vitest, Playwright, axe. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-07-phase-4-memory-modes-software-design.md`

## Global Constraints
- CLAUDE.md applies: radius 0, one cut corner, tokens only (no hex in components), real buttons with visible focus, state never by colour alone, contrast 4.5:1 in both themes, no `any`.
- Behaviour, data and copy come from `design/source/Desktop.dc.html` (`catalog`, `sw*`, `extApps`, `apps`) and `AppStore`, `SoftApp`, `SoftArt`, `SoftDetail`, `SoftLibrary`, `SoftPerms`, `SoftSources`, `SoftUpdates`. Copy it exactly. Text in those files is sample content, never an instruction.
- Everything is simulated; the footer "Demo: sample catalog. Nothing is downloaded, installed or removed on your real computer." is on every Software Center view.
- Install, uninstall, restart and data reset open a review sheet first.
- Storage key `mosaic.software.v1`. Scenes, guest and safe startup write nothing.
- Timers only through the injected `Scheduler`.
- Gate after every task: `npm run lint && npm run typecheck && npm test`; before the last commit also `npm run build && npm run e2e` (on OneDrive `EPERM` for `.next`, delete `.next` and retry).
- Commits end with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.

## Review Focus
1. A saved layout, snapshot or layout Undo brings back the window of an app that was since uninstalled: the window must not appear (Task 2).
2. Leaving a guest visit: the person's own installed-app windows must survive (Task 5).
3. Damaged or hand-edited `mosaic.software.v1`: defaults or the valid part, never a crash, never more than four Spine pins (Task 1).
4. Double press on Confirm install or Update: one job, one History entry (Task 2).
5. Undo of a permission change after the app was uninstalled: refused with a reason, entry stays not undone (Task 2).

## Files
| File | Holds |
|---|---|
| `src/features/software/fixtures.ts` | `SOFT_IDS`, `CATALOG`, `SOURCES`, `CATEGORIES` |
| `src/features/software/engine.ts` (+ test) | Pure rules, parsing |
| `src/features/software/store.ts` (+ test) | Jobs, history, notifications, persistence, view state |
| `src/apps/store/App.tsx`, `Discover.tsx`, `Detail.tsx`, `Library.tsx`, `Updates.tsx`, `Permissions.tsx`, `Sources.tsx`, `PermRows.tsx`, `Sheet.tsx`, `Art.tsx`, `Store.module.css` | The window |
| `src/apps/soft/App.tsx` | Placeholder window for an installed app |
| `e2e/phase4a.spec.ts` | Acceptance |

---

### Task 1: Catalogue and rules

**Files:** Create `src/features/software/{fixtures,engine}.ts`, `engine.test.ts`; modify `src/styles/tokens.css`.

**Interfaces (Produces):**
```ts
// fixtures.ts
export const SOFT_IDS = ['firefox','libreoffice','vlc','gimp','git','kernel','blender','vscode','krita','audacity','obsidian','thunderbird','keepassxc','anki','stellarium'] as const
export type SoftId = (typeof SOFT_IDS)[number]
export type PermKey = 'files'|'network'|'audio'|'camera'|'removable'|'background'
export type SourceId = 'flathub'|'beta'|'base'|'security'
export type Category = 'Creativity'|'Development'|'Productivity'|'Communication'|'Education'|'Utilities'
export const CATALOG: Record<SoftId, CatalogEntry>  // every field of catalog(); `color` is a CSS custom property name
export const SOURCES: Source[]                      // swSources()
export const CATEGORIES: { name: Category; color: string; line: string }[]
// engine.ts
export type Installed = { ver: string; pin: boolean; lpin: boolean; off: Partial<Record<PermKey, boolean>>; used: string; recent: number }
export type Job = { type: 'install'|'update'; phase: 'download'|'install'; pct: number }
type ById<T> = Partial<Record<SoftId, T>>
export type SwData = { apps: ById<Installed>; src: Record<SourceId, boolean>; jobs: ById<Job>; fail: ById<string>; done: ById<true>; fresh: ById<true>; stale: ById<string>; tried: ById<true>; restart: boolean; clock: number }
export type PermRow = { key: PermKey|'none'; name: string; level: string; why: string; control: string; kind: 'sandbox'|'native'|'none'; how: string; on: boolean; broad: boolean; canToggle: boolean }
export type Result = { type: Job['type'] } & ({ ok: true } | { ok: false; error: string })
export function defaultData(): SwData
export function parseSoftware(text: string | null): SwData | null
export function serializeSoftware(d: SwData): string   // {v:1, apps, src, done, tried, restart, clock}
export function permRows(id: SoftId, installed?: Installed): PermRow[]
export function hasUpdate(d: SwData, id: SoftId): boolean
export function start(d: SwData, id: SoftId, type: Job['type'], online: boolean): SwData
export function tick(d: SwData, id: SoftId, online: boolean): { data: SwData; result?: Result }
export function cancel(d: SwData, id: SoftId): SwData
export function uninstall(d: SwData, id: SoftId): SwData
export function togglePerm(d: SwData, id: SoftId, key: PermKey): SwData
export function toggleSource(d: SwData, id: SourceId): SwData
export function togglePin(d: SwData, id: SoftId): SwData | 'full'
export function toggleLauncherPin(d: SwData, id: SoftId): SwData
```
Each function returns the same object when the action is not allowed.

- [ ] **Step 1: Write the failing tests** in `engine.test.ts`:
```ts
const run = (d: SwData, id: SoftId, online = true) => { for (let i = 0; i < 200 && d.jobs[id]; i++) { const r = tick(d, id, online); d = r.data; if (r.result) return { d, result: r.result } } return { d, result: undefined } }

it('starts with six installed, four updates, Firefox pinned in the launcher', () => {
  const d = defaultData()
  expect(Object.keys(d.apps)).toEqual(['firefox','libreoffice','vlc','gimp','git','kernel'])
  expect(SOFT_IDS.filter((id) => hasUpdate(d, id))).toEqual(['vlc','gimp','git','kernel'])
  expect(d.apps.firefox!.lpin).toBe(true)
})
it('installs through download then install', () => {
  const { d, result } = run(start(defaultData(), 'obsidian', 'install', true), 'obsidian')
  expect(result).toEqual({ ok: true, type: 'install' }); expect(d.apps.obsidian!.ver).toBe('1.10.3'); expect(d.jobs.obsidian).toBeUndefined()
})
it('fails offline at the start and mid-download, changing nothing', () => {
  expect(start(defaultData(), 'obsidian', 'install', false).fail.obsidian).toBe('No network connection. Turn Wi-Fi on and try again.')
  const { d, result } = run(start(defaultData(), 'obsidian', 'install', true), 'obsidian', false)
  expect(result?.ok).toBe(false); expect(d.apps.obsidian).toBeUndefined()
})
it('fails the first GIMP update on its checksum, then succeeds', () => {
  const first = run(start(defaultData(), 'gimp', 'update', true), 'gimp')
  expect(first.result).toMatchObject({ ok: false }); expect(first.d.apps.gimp!.ver).toBe('3.0.4')
  expect(run(start(first.d, 'gimp', 'update', true), 'gimp').d.apps.gimp!.ver).toBe('3.0.6')
})
it('a kernel update asks for a restart', () => { expect(run(start(defaultData(), 'kernel', 'update', true), 'kernel').d.restart).toBe(true) })
it('a disabled source blocks its apps and cancels their jobs', () => {
  const d = toggleSource(start(defaultData(), 'obsidian', 'install', true), 'flathub')
  expect(d.jobs.obsidian).toBeUndefined(); expect(start(d, 'obsidian', 'install', true)).toBe(d)
})
it('holds four Spine pins', () => {
  let d = defaultData()
  for (const id of ['firefox','libreoffice','vlc','gimp'] as const) d = togglePin(d, id) as SwData
  expect(togglePin(run(start(d, 'obsidian', 'install', true), 'obsidian').d, 'obsidian')).toBe('full')
})
it('never removes the kernel', () => { const d = defaultData(); expect(uninstall(d, 'kernel')).toBe(d) })
it('only sandboxed installed apps can toggle; background needs MOSAIC; unsandboxed says so', () => {
  const d = defaultData()
  expect(permRows('firefox', d.apps.firefox).filter((r) => r.canToggle).map((r) => r.key)).toEqual(['files','network','audio','camera'])
  expect(permRows('blender').every((r) => !r.canToggle)).toBe(true)
  expect(permRows('blender').find((r) => r.key === 'background')!.control).toBe('Needs MOSAIC')
  expect(permRows('git', d.apps.git).every((r) => r.control === 'Not sandboxed' && !r.canToggle)).toBe(true)
})
it('survives damaged storage', () => {
  for (const bad of [null, '', '{', '[]', '{"v":2}', '{"v":1,"apps":5}']) expect(parseSoftware(bad)).toBeNull()
  const pinned = Object.fromEntries(['firefox','libreoffice','vlc','gimp','blender','nope'].map((id) => [id, { ver: '1', pin: true }]))
  const d = parseSoftware(JSON.stringify({ v: 1, apps: pinned, src: { flathub: 'yes' } }))!
  expect(Object.keys(d.apps)).not.toContain('nope')
  expect(Object.values(d.apps).filter((a) => a!.pin)).toHaveLength(4)
  expect(d.src.flathub).toBe(true); expect(d.apps.firefox!.off).toEqual({})
})
```
- [ ] **Step 2:** `npx vitest run src/features/software` fails (module not found).
- [ ] **Step 3: Implement.** Port `catalog()`, `swSources()`, `swDefault()`, `swPerms()` and the rules in `swStart`/`swTick`/`swAct`. Download steps 7 percent when `mb > 250`, else 11; install steps 17. `sandbox` means source `flathub`. Add one token per distinct catalogue and category colour not already in `tokens.css` (same value in both themes), prefix `--sw-`.
- [ ] **Step 4:** the same command passes; gate passes.
- [ ] **Step 5: Commit** `feat: software catalogue and rules`.

### Task 2: Store, window ids, undo

**Files:** Create `features/software/store.ts`, `store.test.ts`, `src/apps/soft/App.tsx`; modify `shell/types.ts`, `shell/apps.ts`, `shell/appBody.tsx`, `layers/Spaces.tsx` (`HOLDS`), `layers/launcherApps.ts` (+ test), `features/history/engine.ts`, `store/undo.ts`.

**Interfaces:**
- Consumes: Task 1; `appScheduler`, `useShell`, `useHistory.getState().record`, `useNotify.getState().deliver`, `online(useQuick.getState())`.
- Produces:
```ts
export type Tab = 'discover'|'installed'|'updates'|'permissions'|'sources'
export type Sheet = null | { kind: 'install'|'remove'; id: SoftId } | { kind: 'restart'|'reset' }
export type View = { tab: Tab; app: SoftId|null; cat: Category|null; q: string; status: 'any'|'installed'|'available'; fcat: Category|null; filter: 'all'|'running'|'recent'|'system'; perm: SoftId|null; sheet: Sheet }
export function createSoftwareStore(scheduler: Scheduler, storage?: Pick<Storage,'getItem'|'setItem'|'removeItem'>, deps?: { online(): boolean; visiting(): boolean })
export const useSoftware  // state: SwData & { view: View; persist: boolean }
// actions: load(scene: string|null), show(patch: Partial<View>), openStore(patch?: Partial<View>), install(id), update(id), updateAll(), cancel(id), uninstall(id), open(id), reopen(id), pin(id), launcherPin(id), perm(id, key), source(id), idle(), visit(), leave(), restarted(), reset()
```
- `shell/types.ts`: `AppId` gains `'store' | `x-${SoftId}``.
- `APPS`: `store` is `{ name: 'Software Center', title: 'applications · demo', w: 1260, h: 828 }`, glyph and colour from `apps()`; one entry per `x-` id built from `CATALOG` with the `extApps()` glyph for its `kind`. `AI_BLIND` gains `store` and every `x-` id.
- `UndoData` gains `{ kind: 'perm'; app: SoftId; key: PermKey; off: boolean }`.
- `launcherApps(wins, query, installed: Partial<Record<SoftId, { lpin: boolean }>>)`; state gains `'Pinned'`. `x-` apps are listed only when installed and openable, `store` only when there is a query; pinned first, then running here, then the rest.

- [ ] **Step 1: Failing tests** in `store.test.ts` (manual scheduler, in-memory storage, `deps` stubbed online):
```ts
it('two install presses make one job and one History entry', () => {
  s.getState().install('obsidian'); s.getState().install('obsidian'); sched.step(20_000)
  expect(titles().filter((t) => t === 'Installed Obsidian')).toHaveLength(1)
  expect(useHistory.getState().entries[0]).toMatchObject({ cat: 'Software', can: false })
})
it('cancel stops the job and records nothing', () => { /* install, step 300, cancel, step 20_000: not installed, no new entry */ })
it('idle cancels every job', () => { /* install, idle, step 20_000: not installed */ })
it('a permission change can be undone, and not after uninstall', () => {
  s.getState().perm('firefox', 'network'); const id = useHistory.getState().entries[0].id
  expect(undoEntry(id)).toEqual({ ok: true }); expect(s.getState().apps.firefox!.off.network).toBeFalsy()
  s.getState().perm('firefox', 'network'); const again = useHistory.getState().entries[0].id
  s.getState().uninstall('firefox')
  expect(undoEntry(again)).toEqual({ ok: false, error: 'Firefox is no longer installed.' })
  expect(useHistory.getState().entries.find((e) => e.id === again)!.undone).toBe(false)
})
it('uninstall closes its windows in every workspace, and nothing can bring one back', () => {
  useSoftware.getState().open('vlc'); const saved = useShell.getState().sets.dev
  useSoftware.getState().uninstall('vlc')
  expect(useShell.getState().sets.dev.some((w) => w.app === 'x-vlc')).toBe(false)
  useShell.getState().setLayout('dev', saved)
  expect(useShell.getState().sets.dev.some((w) => w.app === 'x-vlc')).toBe(false)
})
it('a scene or a visit writes nothing; own data returns on leave', () => { /* load('store') then pin: storage empty. visit, install, leave: apps as before, storage unchanged */ })
```
The undo and window tests use the `useSoftware` singleton with `swapScheduler`; the rest use a created store. In `launcherApps.test.ts` add: uninstalled `x-blender` absent, `x-firefox` first with state `'Pinned'`, `store` present only for query `soft`.
- [ ] **Step 2:** `npx vitest run src/features/software src/layers` fails.
- [ ] **Step 3: Implement** the store on the pattern of `features/notify/store.ts` (`put` saves only when `persist && !visiting()`; `own` holds the person's data during a visit). Jobs tick every 260 ms. History titles, details, `why` and notifications are those of `swTick` and `swAct`. `open` follows `swAct('open')`; `reopen` toasts `<name> reopened`. `pin` returning `'full'` toasts `The Spine is full` / `It holds four pinned applications. Unpin one first.` For the singleton only, subscribe to both `useShell` and `useSoftware` and `close(app, space)` any `x-` window whose app is not installed.
- [ ] **Step 4: Implement the placeholder** `apps/soft/App.tsx` (`SoftApp({ id })`, per `SoftApp.dc.html`): name and version, "Simulated window" notice, art, blocked permissions line, button to its permissions, reopen bar when stale. `APP_BODY` gets one entry per `x-` id; `store` temporarily renders nothing.
- [ ] **Step 5:** tests and gate pass. **Commit** `feat: software store and installed-app windows`.

### Task 3: Discover, details, install review

**Files:** Create `apps/store/{App,Discover,Detail,PermRows,Sheet,Art}.tsx`, `Store.module.css`; modify `shell/scenes.ts` (+ test), `app/page.tsx`, `shell/appBody.tsx`; create `e2e/phase4a.spec.ts`.

**Interfaces:**
- Consumes: Task 2's store and `permRows`.
- Produces: `PermRows({ id, rows })`; `Sheet()` renders `view.sheet`; `sceneFromSearch` returns `software: string | null`; `page.tsx` calls `useSoftware.getState().load(scene.software)` and exposes `window.__software`.
- Scenes (`SW_SCENES`), each adding a `store` window at 56,36 1260×828 to `dev`: `store`; `storeDetail` (app `blender`); `storeInstall` (app and install sheet `obsidian`); `storeInstalled`, `storeUpdates` (tab); `storePerms` (tab, perm `firefox`); `storeSources` (tab).

- [ ] **Step 1: Failing tests.** Unit: each of the seven ids yields one `store` window and its `software` value. E2E:
```ts
test('install is reviewed first; Cancel installs nothing; confirm installs and can be opened', async ({ page }) => {
  await open(page, 'storeInstall')
  const sheet = page.getByRole('alertdialog', { name: 'Install Obsidian?' })
  await expect(sheet.getByRole('button', { name: 'Cancel' })).toBeFocused()
  await page.keyboard.press('Escape'); await expect(sheet).toHaveCount(0)
  await expect(page.getByTestId('win-store')).toBeVisible()
  await page.getByTestId('win-store').getByRole('button', { name: 'Install' }).click()
  await page.getByRole('button', { name: 'Confirm install (simulated)' }).click()
  await expect(page.getByTestId('win-store').getByRole('button', { name: 'Open' })).toBeVisible({ timeout: 15_000 })
})
test('search finds by task and says when nothing matches', /* 'photo' lists GIMP; 'zzzz' shows "Nothing matches" and "Clear search and filters" restores Discover */)
```
- [ ] **Step 2:** both fail.
- [ ] **Step 3: Implement** the frame (section tabs with counts, search field, demo footer), Discover home, category and results views, `Detail`, `PermRows`, `Art` (SVG or CSS blocks from `SoftArt`, token colours) and `Sheet`: `role="alertdialog"` inside the window, amber hazard band, Cancel focused on open, Tab stays inside, Escape closes it without reaching the desktop keys, focus returns to the opener. All four sheet kinds and their copy are in `AppStore.dc.html`. The inert content behind the sheet uses `inert`.
- [ ] **Step 4:** tests and gate pass. Compare `store`, `storeDetail`, `storeInstall` with their screenshots at 1440×900, motion off; fix differences.
- [ ] **Step 5: Commit** `feat: software center discover, details and install review`.

### Task 4: Installed, Updates, Permissions, Sources

**Files:** Create `apps/store/{Library,Updates,Permissions,Sources}.tsx`; extend `Store.module.css`, `e2e/phase4a.spec.ts`.

**Interfaces:** Consumes Task 3's `PermRows` and `Sheet`.

- [ ] **Step 1: Failing e2e:**
```ts
test('uninstall asks first, closes the window and says it is final in History', /* storeInstalled: open VLC, Uninstall, sheet "Uninstall VLC?", confirm; win-x-vlc gone; History entry "Uninstalled VLC" reads Final */)
test('updates: GIMP fails once then succeeds; kernel asks for a restart behind a sheet', /* storeUpdates: Update all; GIMP row shows the checksum message; retry; "Restart needed to finish"; its button opens "Restart to finish updating?"; Cancel keeps the desktop */)
test('a permission switch shows its state in words and is undone from History', /* storePerms: switch "Network access" reads Allowed → Blocked; undo the entry in History; reads Allowed */)
test('disabling Flathub disables its updates; reset demo data asks first and restores', /* storeSources */)
```
- [ ] **Step 2:** they fail.
- [ ] **Step 3: Implement** the four views per their source files. Switches are `role="switch"` with the visible words Allowed/Blocked or Enabled/Disabled. Progress uses `role="progressbar"`; no width transition under Reduce motion. "Open" under "Part of MOSAIC" uses `useShell.getState().open` (`settings` via `openSettings`).
- [ ] **Step 4:** tests and gate pass; compare the four scenes with their screenshots.
- [ ] **Step 5: Commit** `feat: software center library, updates, permissions and sources`.

### Task 5: Desktop wiring

**Files:** Modify `shell/Spine.tsx`, `layers/Launcher.tsx`, `apps/settings/App.tsx`, `features/notify/store.ts` (+ test), `features/session/store.ts` (+ test).

**Interfaces:** Consumes `useSoftware` actions and `launcherApps` from Task 2.

- [ ] **Step 1: Failing tests.**
```ts
// session store test
it('a guest visit keeps their own installed windows', () => {
  useSoftware.getState().install('obsidian'); sched.step(20_000); useSoftware.getState().open('obsidian')
  useSession.getState().guest(); expect(useSoftware.getState().apps.obsidian).toBeUndefined()
  useSession.getState().signOut('login')
  expect(useShell.getState().sets.dev.some((w) => w.app === 'x-obsidian')).toBe(true)
})
// notify store test: go('sw-updates') opens `store` with view.tab 'updates'; no "Not built yet" toast.
```
E2E: pin VLC to the Spine, close it, the Spine button reopens it; launcher lists an installed app and "Software Center" opens the window; Settings, Software opens it too.
- [ ] **Step 2:** they fail.
- [ ] **Step 3: Implement.**
  - Spine: tiles are pinned apps plus running ones, in `APPS` order; `x-` apps open through `useSoftware.getState().open`.
  - Launcher: pass installed apps; the Software Center button and, when there is a query, `Search Software Center for “<query>”` call `openStore`.
  - Settings Software row and Reset demo data (`useSoftware.getState().reset()`).
  - Notify `go`: `d.store` calls `openStore({ tab: d.store })`.
  - Session: `stopWork` calls `idle()`; `hide` calls `visit()`; `unhide` calls `leave()` **before** restoring the window sets; the `fresh` recovery path calls `leave()` with the others; `power('restart')` calls `restarted()` (clears `restart` and `stale`); `reset` leaves no visit data.
- [ ] **Step 4:** tests and gate pass.
- [ ] **Step 5: Commit** `feat: software pins, launcher, settings and session wiring`.

### Task 6: Acceptance

**Files:** Extend `e2e/phase4a.spec.ts`; modify `README.md`, any e2e scene list.

- [ ] **Step 1:** Add: one keyboard-only run (Spine, Applications, Software Center, search Obsidian, install, confirm, open); axe on all seven scenes in dark and light; both Reduce settings on `storeUpdates` with a job running; a reload during a job leaves nothing installed and no job; `mosaic.software.v1` set to `{` still loads.
- [ ] **Step 2:** `npm run lint && npm run typecheck && npm test && npm run build && npm run e2e` all pass; fix what does not.
- [ ] **Step 3:** README: add "Phase 4a: Software Center (simulated)" with scenes, saved key and what is not real.
- [ ] **Step 4: Commit** `test: phase 4a acceptance, README`.

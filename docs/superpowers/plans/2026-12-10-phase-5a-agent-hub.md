# Phase 5a: Agent Hub Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A working, simulated Agent Hub: overview, add agent, connect, per-agent limits, preferences, rooms list, and the install, locate and workspace-access sheets.

**Architecture:** `features/agents` holds pure rules over one data object, and a Zustand store that adds persistence, the install timer, History and notifications, built the same way as `features/software/store.ts`. The Hub is one window (`hub`) with an internal page switch. The sheet is a desktop-level component, which 5b reuses for session approvals.

**Tech Stack:** Next.js 16, React 19, TypeScript strict, Zustand 5, CSS modules, Vitest, Playwright with axe. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-10-phase-5-agents-design.md`

**Source:** `design/source/` `AppHub`, `HubHome`, `HubAdd`, `HubDetail`, `HubPrefs`, `HubRooms`, `RoomList`, `LayerApproval`, and in `Desktop.dc.html` the `agents`, `agName`, `agBy`, `agDefault`, `agSamples`, `agAct`, `agView` methods and the install/locate/grant branches of `decide`. All user-facing copy comes verbatim from these files unless this plan says otherwise.

## Global Constraints

- Everything is simulated; keep a visible "simulated" label wherever a user could think an action is real.
- No field asks for a password, API key or token. No `type="password"` input.
- Never claim a provider is really connected.
- Radius 0, one cut corner per element, tokens only through CSS variables (add new tokens to `src/styles/tokens.css` with dark and light values), text contrast 4.5:1 in both themes, state never by colour alone.
- Mint = active, safe, done. Amber = approval, isolation, caution only. Red = destructive only.
- Every interactive element is a real button, input or select with a visible focus ring.
- TypeScript strict; no `any` without a comment.
- Persistence key `mosaic.agents.v1`, wrapped in try/catch. Scenes, guest and safe startup write nothing.
- Gestures and background events never approve anything. Sheets are answerable only when session phase is `desktop`.
- Gate before a task is done: `npx eslint --ignore-pattern ".claude/**" && npm run typecheck && npm test`, plus that task's e2e tests. The full suite and build run in Task 6.
- Leave `.claude/` and `HANDOFF-*.md` untracked. End commit messages with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.

## Review Focus

- A secret typed into the custom program's name or command: refused with a message, never stored (Task 1).
- Tampered or old `mosaic.agents.v1` (agent set as default `agy`, unknown status, bad permission word, not JSON): defaults, no crash (Task 1).
- Reload, reset or "forget" in the middle of an install or sign-in: no stuck "Installing" or "Connecting", no late timer reviving the agent (Task 2).
- A guest or safe visit, or a named scene: the person's saved agents are unchanged (Task 2).
- A sheet already open when the screen locks, or a second sheet request: no answer while away, one sheet at a time (Tasks 2 and 4).

## Parts held for later (say so, never fake it)

Starting, opening or reviewing a session shows the toast `Not built yet (Phase 5b)` / `Agent sessions arrive in the next part. This prototype is simulated.` "Open beside editor" and per-Mode preferred agent are left out until 5c.

---

### Task 1: Agent data and rules

**Files:**
- Create: `src/features/agents/fixtures.ts`, `src/features/agents/engine.ts`
- Test: `src/features/agents/engine.test.ts`

**Interfaces — Produces:**
```ts
export const AGENT_IDS = ['claude', 'gemini', 'codex', 'custom', 'agy'] as const
export type AgentId = (typeof AGENT_IDS)[number]
export type Status = 'ready' | 'signedout' | 'signingin' | 'failed' | 'missing' | 'installing'
export type Level = 'allow' | 'ask' | 'off'
export type PermKey = 'read' | 'edit' | 'run' | 'net'
export type Perms = Record<PermKey, Level>            // read and edit are only 'allow' | 'off'
export type ProfileId = 'readonly' | 'developer' | 'restricted' | 'custom'
export type Opts = { bySpace: Record<'dev' | 'study' | 'reel', AgentId | ''>; profile: ProfileId; done: boolean; ask: boolean; stop: boolean; keep: 5 | 10 | 25; text: 11 | 12 | 14; layout: boolean; spine: boolean }
export type SampleSession = { id: string; agent: AgentId; project: string; name: string; last: string; phase: 'done' | 'stopped' | 'blocked' }
export type AgentData = { st: Record<AgentId, Status>; def: AgentId; share: Record<AgentId, boolean>; limits: Partial<Record<AgentId, Partial<Perms>>>; custom: { name: string; cmd: string }; used: Partial<Record<AgentId, string>>; opts: Opts; sessions: SampleSession[] }
// fixtures: AGENTS: Record<AgentId, { short; by; tone: string /* CSS var name */; text; how: string[]; sign; fail; cmd; install; account; source }>, PROFILES, ROOMS (the sample room list)
// engine:
export function initialData(): AgentData
export function agentName(d: AgentData, id: AgentId): string   // custom: trimmed own name or 'Custom Agent'
export function looksSecret(text: string): boolean
export function cap(limits: Partial<Perms> | undefined, perms: Perms): Perms
export function cycleLimit(d: AgentData, id: AgentId, key: PermKey): AgentData  // run/net: allow→ask→off→allow; read/edit: allow→off→allow
export function setStatus(d: AgentData, id: AgentId, st: Status): AgentData
export function disconnect(d: AgentData, id: AgentId, to: 'signedout' | 'missing'): AgentData  // also share[id]=false
export function addCustom(d: AgentData): { data: AgentData } | { error: string }
export function removeCustom(d: AgentData): AgentData   // def falls back to 'claude'
export function setDefault(d: AgentData, id: AgentId): AgentData  // 'agy' returns d
export function serializeAgents(d: AgentData): string   // {v:1,...}
export function parseAgents(text: string | null): AgentData | null  // signingin→signedout, installing→missing
```

- [ ] **Step 1: Write the failing tests**

```ts
test('starting state', () => {
  const d = initialData()
  expect(d.st).toEqual({ claude: 'ready', gemini: 'ready', codex: 'signedout', custom: 'missing', agy: 'missing' })
  expect(d.def).toBe('claude')
  expect(d.share).toEqual({ claude: true, gemini: true, codex: false, custom: false, agy: false })
})
test('limits only narrow', () => {
  const p: Perms = { read: 'allow', edit: 'off', run: 'ask', net: 'off' }
  expect(cap({ edit: 'allow', run: 'off', net: 'allow' }, p)).toEqual({ read: 'allow', edit: 'off', run: 'off', net: 'off' })
  expect(cap(undefined, p)).toEqual(p)
})
test.each(['my-agent --api_key=abc', 'run TOKEN=1', 'password: hunter2', 'x secret=y', 'a sk-abcdefghijklmnopqrstuvwx', 'ghp_abcdefghijklmnopqrstuvwxyz0123456789'])('refuses a secret: %s', (s) => expect(looksSecret(s)).toBe(true))
test.each(['my-agent --workspace .', 'Add a score trend to getPulse', 'tokenizer tests'])('allows: %s', (s) => expect(looksSecret(s)).toBe(false))
test('custom program needs both fields and no secret', () => {
  const d = initialData()
  expect(addCustom(d)).toEqual({ error: 'Give the agent a name and the command that starts it.' })
  expect(addCustom({ ...d, custom: { name: 'x', cmd: 'x --token=1' } })).toEqual({ error: 'Leave keys and passwords out of the name and command.' })
  expect(addCustom({ ...d, custom: { name: 'x', cmd: 'x' } })).toMatchObject({ data: { st: { custom: 'signedout' } } })
})
test('disconnect turns sharing off', () => {
  const d = disconnect(initialData(), 'claude', 'signedout')
  expect([d.st.claude, d.share.claude]).toEqual(['signedout', false])
})
test('stored data is validated', () => {
  expect(parseAgents('nope')).toBeNull()
  expect(parseAgents(JSON.stringify({ v: 2 }))).toBeNull()
  const bad = JSON.parse(serializeAgents(initialData()))
  bad.def = 'agy'; bad.st.codex = 'signingin'; bad.st.gemini = 'banana'; bad.limits = { claude: { run: 'always' } }; bad.custom = { name: 'x', cmd: 'x token=1' }
  const d = parseAgents(JSON.stringify(bad))!
  expect(d.def).toBe('claude'); expect(d.st.codex).toBe('signedout'); expect(d.st.gemini).toBe('ready')
  expect(d.limits.claude?.run).toBeUndefined(); expect(d.custom).toEqual({ name: '', cmd: '' })
})
```
Sessions come from the fixtures, not from storage, in this part (the three samples in `agSamples`: Menu scoring tests / gemini / done; Timeline ordering / claude / stopped; Review API v2 / codex / blocked).

- [ ] **Step 2:** `npm test -- agents` — expect FAIL, module not found.
- [ ] **Step 3:** Implement. `looksSecret`: `/(api[_-]?key|token|password|secret)\s*[:=]/i`, or a known key prefix (`sk-`, `ghp_`, `github_pat_`, `AKIA`, `AIza`) followed by 16+ key characters, or any unbroken run of 32+ of `[A-Za-z0-9_-]` containing both a letter and a digit.
- [ ] **Step 4:** `npm test -- agents` — expect PASS.
- [ ] **Step 5:** Commit `feat: agents data and rules`.

### Task 2: Agents store

**Files:**
- Create: `src/features/agents/store.ts`
- Test: `src/features/agents/store.test.ts`

**Interfaces — Consumes:** Task 1; `useHistory.getState().record`, `useNotify.getState()`, `useShell`, `useSession`, `Scheduler`.

**Produces:**
```ts
export type Page = 'home' | 'add' | 'detail' | 'prefs' | 'rooms'
export type AgentSheet = { kind: 'grant' | 'install' | 'locate'; agent: AgentId }
export type Draft = Opts & { def: AgentId }
export function createAgentStore(scheduler: Scheduler, storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>, deps?: { visiting(): boolean; onDesktop(): boolean })
export const useAgents  // state: AgentData & { page: Page; detail: AgentId; sheet: AgentSheet | null; draft: Draft | null; saved: boolean; error: string; persist: boolean }
// actions:
load(scene: string | null): void; show(page: Page, detail?: AgentId): void; openHub(page?: Page, detail?: AgentId): void
connect(id); signedIn(id); connectFailed(id); cancelConnect(id); disconnect(id); forget(id)
ask(sheet: AgentSheet): void; answer(v: 'yes' | 'no' | 'later'): void
setCustom(patch: Partial<{ name: string; cmd: string }>); addCustom(); removeCustom()
cycleLimit(id, key); toggleShare(id); makeDefault(id)
edit(patch: Partial<Draft>); savePrefs(); reset(): void
```
Behaviour: copy the History entries, toasts and notification resolution of the source's `connect`, `signed`, `disconnect`, `default` and `decide` branches. `signedIn` opens the `grant` sheet only when `share[id]` is false. Yes on `install` sets `installing`, then `signedout` after 2600 ms through the scheduler; `forget`, `reset`, `load` and a repeated install cancel that timer. `answer` does nothing unless `onDesktop()`; `later` only closes. `ask` replaces any open sheet. Answering `grant` resolves unanswered notifications with `dest.app === 'hub' && dest.sheet === 'grant'` (only for `claude`, the only agent the sample notes name). `load(scene)` follows the software store: a named scene sets scene state and `persist: false`.

Scene state: `agentadd` page add; `agentconnect` detail codex; `agentprefs` prefs; `agentrooms` rooms; every other scene and `null` page home.

- [ ] **Step 1: Write the failing tests** (manual scheduler and a Map-backed storage, as in `software/store.test.ts`)

```ts
test('signing in an agent that may not share asks for access, and no means no', () => {
  const s = make()
  s.getState().signedIn('codex')
  expect(s.getState().sheet).toEqual({ kind: 'grant', agent: 'codex' })
  s.getState().answer('no')
  expect(s.getState().share.codex).toBe(false)
  expect(s.getState().st.codex).toBe('ready')
})
test('nothing is answered away from the desktop', () => {
  const s = make({ onDesktop: () => false })
  s.getState().ask({ kind: 'install', agent: 'claude' }); s.getState().answer('yes')
  expect(s.getState().st.claude).toBe('ready')
  expect(s.getState().sheet).not.toBeNull()
})
test('a cancelled install never comes back', () => {
  const { s, scheduler } = makeWithScheduler()
  s.getState().ask({ kind: 'install', agent: 'custom' }); s.getState().answer('yes')
  expect(s.getState().st.custom).toBe('installing')
  s.getState().reset(); scheduler.step(5000)
  expect(s.getState().st.custom).toBe('missing')
})
test('a scene and a visit write nothing', () => {
  // load('hub') then makeDefault('gemini'): storage.getItem('mosaic.agents.v1') stays null
  // same with deps.visiting() true
})
test('limits and default persist, view state does not', () => { /* cycleLimit + makeDefault, new store reads them; page is 'home', sheet null */ })
```
- [ ] **Step 2:** `npm test -- agents` — FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `npm test` — PASS.
- [ ] **Step 5:** Commit `feat: agents store`.

### Task 3: Hub window, Overview and Add agent

**Files:**
- Create: `src/apps/hub/App.tsx` (nav + page switch), `src/apps/hub/Home.tsx`, `src/apps/hub/Add.tsx`, `src/apps/hub/AgentTile.tsx`, `src/apps/hub/Hub.module.css`
- Modify: `src/shell/types.ts`, `src/shell/apps.ts` (`hub`: name `Agent Hub`, title `third-party coding agents`, 1160×820, added to `AI_BLIND`), `src/shell/appBody.tsx`, `src/shell/scenes.ts` (+`AGENT_SCENES = ['hub','agentadd','agentconnect','agentprefs','agentrooms']`, `agents` field on the result), `src/shell/Spine.tsx` (Agent Hub button opens the window; no second tile for `hub`), `src/app/page.tsx` (`useAgents.getState().load(scene.agents)`, `__agents` hook), `src/layers/Command.tsx:238` (Rooms text says Phase 6)
- Test: `src/shell/scenes.test.ts`, `e2e/phase5a.spec.ts`

**Interfaces — Consumes:** `useAgents` (Task 2). **Produces:** `<AgentTile id size />`; `AppId` includes `'hub'`; window `data-testid="win-hub"`.

`hub` scene window: x112 y52 w1180 h800. Other agent scenes: x112 y40 w1160 h820.

- [ ] **Step 1: Write the failing tests**

```ts
// scenes.test.ts
expect(sceneFromSearch('?scene=agentadd').agents).toBe('agentadd')
expect(sceneFromSearch('?scene=hub').state.sets.dev.some((w) => w.app === 'hub')).toBe(true)
// e2e/phase5a.spec.ts
test('the Spine opens Agent Hub with agents grouped by state', async ({ page }) => {
  await open(page); await page.getByRole('button', { name: 'Agent Hub' }).click()
  const hub = page.getByTestId('win-hub')
  for (const h of ['Connected', 'Installed, needs sign-in', 'Available']) await expect(hub.getByRole('heading', { name: h })).toBeVisible()
  await expect(hub).toContainText('simulated')
  await hub.getByRole('button', { name: 'Set as default Gemini CLI' }).click()
  await expect(hub.getByTestId('default-agent')).toHaveText('Gemini CLI')
})
test('starting a session says it is not built yet', /* click "New session": toast text 'Not built yet (Phase 5b)' */)
test('add agent lists four providers and opens one', /* nav "Add agent", button "Choose Codex" → heading "Codex" */)
```
- [ ] **Step 2:** run both — FAIL.
- [ ] **Step 3:** Implement from `AppHub`, `HubHome`, `HubAdd`. Recent sessions come from `sessions`; clicking one shows the 5b toast.
- [ ] **Step 4:** tests PASS; compare `?scene=hub` and `?scene=agentadd` with `design/screens/SceneAgentHub.jpg` and `SceneAgentAdd.jpg` at 1440×900.
- [ ] **Step 5:** Commit `feat: agent hub window, overview and add agent`.

### Task 4: Agent detail, connecting and the sheet

**Files:**
- Create: `src/apps/hub/Detail.tsx`, `src/panels/AgentSheet.tsx`, `src/panels/AgentSheet.module.css`
- Modify: `src/app/page.tsx` (render `<AgentSheet />` inside the session gate), `src/features/notify/store.ts:137` (`d.app === 'hub'` opens the Hub, and `d.sheet === 'grant'` asks for `{ kind: 'grant', agent: 'claude' }`)
- Test: `e2e/phase5a.spec.ts`

**Interfaces — Produces:** `<AgentSheet />`, which renders `useAgents().sheet` as `role="alertdialog"` attached to the Spine, not modal. 5b adds a session kind to it.

Focus: the sheet only opens from a person's click, so focus goes to "Decide later" (so Enter never approves). `Esc` is "Decide later". Focus returns to the opener on close. Tile, kind label, rows, warning and button labels come from `LayerApproval.dc.html`; for `grant`, the "Project folders" row names `~/Projects/devpulse` only and the edit row says `Edits files inside the project.` (single sessions use no worktree; spec "My calls").

- [ ] **Step 1: Write the failing tests**

```ts
test('connecting Codex asks for workspace access, and declining shares nothing', async ({ page }) => {
  await open(page, 'agentconnect'); const hub = page.getByTestId('win-hub')
  await hub.getByRole('button', { name: 'Connect with OpenAI' }).click()
  await expect(hub.getByRole('status')).toContainText('MOSAIC cannot see your password, key or token')
  await hub.getByRole('button', { name: 'Simulate: approved' }).click()
  const sheet = page.getByRole('alertdialog', { name: 'Let Codex work in DevPulse?' })
  await expect(sheet.getByRole('button', { name: 'Decide later' })).toBeFocused()
  await sheet.getByRole('button', { name: 'Don’t allow' }).click()
  await expect(hub.getByRole('button', { name: /^Send content to OpenAI: Off/ })).toBeVisible()
})
test('a failed connection can be retried or put back', /* Simulate: connection fails → alert "Connection failed (simulated)" → "Back to not authenticated" */)
test('no page of the hub has a password field', /* for each of the five views: expect(page.locator('input[type=password]')).toHaveCount(0) */)
test('the sample access notification opens the sheet and Escape answers nothing', /* notification "Review request" → sheet visible → Escape → hidden, notification still unanswered */)
test('a secret in a custom command is refused', /* detail custom, fill name "x", command "x token=1", "Add this program" → alert; localStorage does not contain "token=1" */)
```
- [ ] **Step 2:** FAIL. - [ ] **Step 3:** Implement from `HubDetail` and `LayerApproval`.
- [ ] **Step 4:** PASS; compare `?scene=agentconnect` with `SceneAgentConnect.jpg`.
- [ ] **Step 5:** Commit `feat: agent connection, limits and access sheet`.

### Task 5: Preferences, Rooms list and reset

**Files:**
- Create: `src/apps/hub/Prefs.tsx`, `src/apps/hub/Rooms.tsx`
- Modify: `src/apps/settings/App.tsx` (~246: also `useAgents.getState().reset()`)
- Test: `e2e/phase5a.spec.ts`

Preferences from `HubPrefs`, without the "Preferred per Adaptive Mode" group (5c). "Clear finished" and "Reset agent demo data" work on the sample sessions. Choices that only matter once sessions exist (notifications, keep, text size, layout, Spine) are saved now and used in 5b and 5c. Rooms list from `HubRooms` + `RoomList`, using `ROOMS`; every action there shows `Not built yet (Phase 6)` / `Agent Rooms arrive in Phase 6. This prototype is simulated.`

- [ ] **Step 1: Write the failing tests**

```ts
test('preferences save only when asked', /* choose default Gemini → "Unsaved changes"; localStorage unchanged → "Save preferences" → "Preferences saved"; Overview shows Gemini CLI */)
test('leaving preferences drops unsaved changes', /* change, go to Overview, return: old value */)
test('opening a room says Rooms arrive in Phase 6', /* ?scene=agentrooms, first room button */)
test('keyboard only: Spine to a saved preference', /* Tab/Enter only, from the Agent Hub Spine button */)
```
- [ ] **Step 2:** FAIL. - [ ] **Step 3:** Implement (`show()` clears `draft`, `saved`, `error`).
- [ ] **Step 4:** PASS; compare `?scene=agentprefs`, `agentrooms` with their screenshots.
- [ ] **Step 5:** Commit `feat: agent preferences and rooms list`.

### Task 6: Acceptance

**Files:**
- Modify: `e2e/phase5a.spec.ts`, `e2e/scenes.spec.ts` (if it lists scenes), `README.md`

- [ ] **Step 1:** Add, following `e2e/phase4c.spec.ts`: axe with no violations on each of the five scenes and with the grant sheet open, in dark and light; both Reduce settings on `?scene=hub`.
- [ ] **Step 2:** README: Agent Hub in the feature list; sessions and approvals not built yet.
- [ ] **Step 3:** `npx eslint --ignore-pattern ".claude/**" && npm run typecheck && npm test && npm run build && npm run e2e -- --workers=2` — all pass (about 30 minutes; run in the background; on OneDrive `EPERM` delete `.next` and retry).
- [ ] **Step 4:** Commit `test: phase 5a acceptance`.

Then the final whole-branch review (base `main`) and one fix wave. Ask the user: merge, PR or keep (`gh` is not installed).

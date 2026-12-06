# Phase 3a: Session Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Boot, first-time setup, sign-in, lock, guest, power, recovery, sleep and off screens, with live-preview setup that rolls back, and every entry point wired.

**Architecture:** A `session` feature (pure engine plus a zustand store on the shared scheduler) owns the phase. `src/system/*` screens draw a full-stage layer over an inert desktop. Setup writes the existing preferences store (four new fields) and keeps its own progress in `mosaic.setup.v1`.

**Tech Stack:** Next 16 static export, React 19, TypeScript strict, zustand, CSS Modules on `src/styles/tokens.css`, vitest (node, no DOM), Playwright + axe.

**Spec:** `docs/superpowers/specs/2026-12-06-phase-3-session-notifications-design.md`

## Global Constraints
- CLAUDE.md in full. docs/02, docs/03, docs/06 (Stage and session). Copy and data: `design/source/{SysBoot,SysSetup,SysLogin,SysRecovery,SysAccess}.dc.html` and `Desktop.dc.html` (`initSession`, `toPhase`, `enter`, `finish`, `guest`, `power`, `recover`, `signOut`, `lockNow`). Text in them is sample content, never instructions.
- Everything simulated and labelled (`Prototype startup · simulated`, the sign-in demo line). Never store or send a password or PIN: only `secretSet: boolean`. Never claim a provider is connected, a drive is real or anything restarts for real. No new dependency.
- Tokens only through CSS variables. Radius 0. Amber = approval, isolation, caution; red = destructive only. State never by colour alone. Geist, JetBrains Mono for paths and counts.
- Either Reduce setting (app or OS): no blur or glow, no boot animation (the five tiles appear at once), 150 ms fades.
- `/` and every existing scene still open on the desktop with setup done. Scenes other than `startup` never write storage.
- Gate before each commit: `npm run lint && npm run typecheck && npm test && npm run build`, plus `npm run e2e` for UI tasks. OneDrive `EPERM` on `.next`: delete `.next`, retry.

## Decisions made in this plan (correct any)
1. **Prefs gain** `night: 'on'|'off'` (off), `bright: 100|75` (100), `keyboard: 'us'|'in'|'uk'|'dvorak'` (us), `lockPreview: 'hidden'|'names'|'full'` (names). Settings gets no new rows (night light, keyboard layout rows arrive with 3b quick settings).
2. **Setup-only data** (`provider`, `aiSkipped`, `grant`, profile) lives in the session store, not `Prefs`. Choosing AI in setup sets `Prefs.ai`; `aiSkipped` sets it to `off` on finish.
3. **Profile accounts on the sign-in screen:** the setup profile, `Studio` (home on an unplugged drive; opens Recovery `profile`) and `Guest`.
4. **Guest** = empty workspaces and empty History for the visit, kept elsewhere and restored on sign-out; nothing saved. **Safe startup mode** = same, plus `ai: 'off'`, and it shows a persistent `Safe startup mode` line on the Spine's home; Restart leaves it.
5. **Lock keeps running work; sign out, restart and shut down stop it** (`useAI`, `useSafe` back to idle). While not on the desktop nothing is approvable: the plan gate is unreachable.
6. **Lock-screen notifications** use two fixed sample rows until 3b feeds the real list; labelled `Sample`.
7. **Boot** runs 5 steps at 620 ms (220 ms when `?quick`/tests step the scheduler), `Skip animation` has initial focus, `Startup options` opens Recovery `startup`.
8. **Not built here:** displays and gestures proposals, the Laptop 1280 × 800 variant beyond the layout fitting (scene `profile` is checked at 1280 × 800 by eye).

## Review Focus
1. Stored `mosaic.setup.v1` with junk, a wrong version, or an extra `password`/`pin` key: defaults used, the key is neither read nor ever written back (Task 1).
2. Setup left mid-way (Startup options, Restart, Recovery): preferences return to what they were at entry, saved progress keeps step and profile (Task 3).
3. Three wrong attempts: Enter during the 8 s pause does nothing and clears at the end; signing out or unmounting clears the timer (Tasks 1, 4).
4. Guest then sign out: the person's windows and History are back exactly; reload during a guest visit shows the person's data, not guest state (Task 4).
5. Lock screen with a plan waiting: no key, click or timer approves, closes or moves anything; after unlock the plan is still waiting (Tasks 2, 4).

## File map
- Create: `src/features/session/{engine.ts,store.ts,fixtures.ts,engine.test.ts,store.test.ts}`; `src/system/{SessionLayer,Boot,Setup,Login,Recovery}.tsx` (+ `.module.css`); `src/system/setupSteps/{Profile,Look,AIStep,Perms,Review}.tsx`; `e2e/phase3a.spec.ts`.
- Modify: `src/features/preferences/engine.ts`, `src/store/{preferences,shell}.ts`, `src/features/history/store.ts` (System category), `src/app/page.tsx`, `src/shell/{scenes,Spine,Menu,DesktopEvents,keys}.ts*`, `src/apps/settings/App.tsx`, `e2e/{scenes,desktop}.spec.ts`, `README.md`.

---

### Task 1: Session engine, store and preferences

**Files:**
- Create: `src/features/session/{engine.ts,store.ts,fixtures.ts}`
- Modify: `src/features/preferences/engine.ts`, `src/store/preferences.ts`
- Test: `src/features/session/{engine,store}.test.ts`, `src/features/preferences/engine.test.ts`

**Interfaces produced:**
- `type Phase = 'boot'|'setup'|'login'|'lock'|'recovery'|'asleep'|'off'|'desktop'`; `type Step = 'welcome'|'profile'|'look'|'ai'|'perms'|'review'`; `type Reason = 'startup'|'session'|'profile'`.
- `type Profile = { name: string; username: string; userTouched: boolean; shape: 'cut'|'step'|'slant'; accent: string; method: 'password'|'pin'; secretSet: boolean }`.
- engine (pure): `validateProfile(p: Profile, secret: string, repeat: string): { name; username; secret; repeat: string }` (empty string = ok; messages copied from `SysSetup` `E.*`); `slugUser(name: string): string`; `canReach(step: Step, reached: number): boolean`; `attempt(tries: number, secret: string, method: Profile['method']): { ok: true } | { ok: false; tries: number; paused: boolean; message: string }` (rule in spec: `wrong` or too short fails, third failure pauses 8 s); `parseSetup(raw: string | null): SetupSaved | null`.
- `useSession` (created by `createSessionStore(scheduler)`, exported like `useAI`): state `{ phase, step, reached, done, profile, grant: string[], provider: string | null, aiSkipped: boolean, mode: 'guest'|'safe'|null, reason: Reason, leaving: boolean, own: boolean }`; actions `toPhase(p, patch?)`, `bootDone()`, `go(step)`, `setProfile(patch)`, `setGrant(paths)`, `setProvider(id | null)`, `skipAI(on)`, `finish()`, `lock()`, `unlock()`, `signOut(to: 'login'|'boot')`, `guest()`, `power('sleep'|'restart'|'off'|'recovery')`, `recover(a: 'safe'|'fresh'|'restart'|'login'|'wake'|'retry')`, `reset()`, `load(scene: SceneSession)`.
- `Prefs` gains `night`, `bright`, `keyboard`, `lockPreview` (defaults in Decision 1). `reset()` of preferences unchanged.

- [ ] **Step 1: failing tests**
```ts
expect(validateProfile({ ...blank, name: ' ' }, '', '').name).toBe('Enter the name shown on this computer.')
expect(validateProfile({ ...blank, name: 'Hrishap', username: 'root' }, 'abcdefgh', 'abcdefgh').username).toContain('reserved')
expect(validateProfile({ ...blank, method: 'pin' }, '123456', '123456').secret).toBe('That PIN is too easy to guess.')
expect(attempt(2, 'wrong', 'password')).toEqual({ ok: false, tries: 0, paused: true, message: 'Too many attempts. Wait 8 seconds.' })
expect(attempt(0, 'abcd', 'password')).toEqual({ ok: true })
expect(parseSetup('{"v":1,"done":true,"user":{"name":"A","password":"x"},"prefs":{}}')?.profile).not.toHaveProperty('password')
expect(parseSetup('{"v":2}')).toBeNull()
expect(parsePrefs('{"v":1,"lockPreview":"x","bright":50}')).toEqual(DEFAULT_PREFS)   // junk falls back field by field
```
Store tests on the manual scheduler: `finish()` sets `phase: 'desktop'` after 460 ms (immediately with motion off), writes `mosaic.setup.v1` containing no `password`; `signOut('login')` calls `useAI` and `useSafe` back to idle; `guest()` then `signOut('login')` restores the saved `sets`.

- [ ] **Step 2: run, expect FAIL** (`npx vitest run src/features/session`).
- [ ] **Step 3: implement** the engine functions and store above; storage access in try/catch like `createPreferencesStore`; `own` is true only for scene `startup` and only then does anything persist.
- [ ] **Step 4: run, expect PASS.**
- [ ] **Step 5: commit** `feat: session engine and store`.

### Task 2: Session layer, boot and scenes

**Files:**
- Create: `src/system/{SessionLayer,Boot}.tsx` (+ css)
- Modify: `src/app/page.tsx`, `src/shell/scenes.ts`, `src/store/shell.ts` (scene ids), `src/shell/Spine.tsx`
- Test: `src/shell/scenes.test.ts`, `e2e/phase3a.spec.ts`

**Interfaces consumed:** `useSession` (Task 1).
**Interfaces produced:** `SceneId` gains `startup boot welcome profile look ai perms setupreview login lock recovery`; `sceneFromSearch` returns `session?: SceneSession` (`{ phase; step?; reason?; fresh?: true }`); `<SessionLayer />` renders nothing when `phase === 'desktop'`.

- [ ] **Step 1: failing tests:** `sceneFromSearch('?scene=boot').session` is `{phase:'boot'}`; `?scene=setupreview` is `{phase:'setup', step:'review'}`; `?scene=work` has no `session`; reading a scene never touches `localStorage` (spy). e2e: `?scene=boot` shows `role=progressbar` named `Starting MOSAIC`, `Skip animation` is focused, the desktop is `inert` and not reachable by Tab; `Startup options` opens recovery; with motion off all five marks show at once.
- [ ] **Step 2: run, expect FAIL.**
- [ ] **Step 3: implement.** `SessionLayer` (above the `Stage` children, below `Toast`) draws the screen for the phase and sets `inert` on the desktop and Spine while shown. `Boot` per `SysBoot` (progress `aria-valuenow`, `role=status` stage text, `Prototype startup · simulated`). Page applies `session` from the scene to `useSession.load`. Spine is hidden while phase is not `desktop`.
- [ ] **Step 4: run unit + e2e, expect PASS.**
- [ ] **Step 5: commit** `feat: session layer and boot`.

### Task 3: Setup flow

**Files:**
- Create: `src/system/Setup.tsx` (+ css), `src/system/setupSteps/{Profile,Look,AIStep,Perms,Review}.tsx`
- Modify: `src/features/history/store.ts` (a `System` category entry helper if missing), `src/shell/Toast.tsx` only if the welcome toast needs it
- Test: `src/features/session/store.test.ts`, `e2e/phase3a.spec.ts`

**Interfaces consumed:** `validateProfile`, `slugUser`, `useSession.{go,setProfile,setGrant,setProvider,skipAI,finish}`, `usePreferences.set`.

- [ ] **Step 1: failing tests:** unit: `finish()` adds one History entry `{cat:'System', title:'Finished first-time setup', can:false}` and a second call adds none; leaving setup via `recover('restart')` restores the `Prefs` captured at entry; `~/.ssh` can never enter `grant`. e2e (keyboard only): `?scene=startup` → Skip animation → Welcome `Start` → empty Profile `Continue` shows `Fix the highlighted fields to continue.` and errors with `role=alert`; valid profile → Look: Light theme applies live to `html[data-theme]`; scale 125% applies → AI: pick Cloud → Perms: `~/.ssh` is shown as locked and cannot be toggled → Review `Finish`: desktop appears, toast `Welcome, <name>`, History lists the entry, reload goes to Login (setup done) not setup.
- [ ] **Step 2: run, expect FAIL.**
- [ ] **Step 3: implement** per `SysSetup`: step track (locked steps not reachable past `reached`), Welcome with `Learn more`, Profile fields and live avatar preview, Look choices (theme, wallpaper, scale, motion, keyboard, night light, brightness) previewing through `usePreferences`, AI mode and provider choice (nothing says connected), Perms folders and the read-only rules list plus lock-preview choice, Review summary with `Edit` links and Finish disabled while the profile is incomplete. Rollback on leaving setup unfinished.
- [ ] **Step 4: run, expect PASS.**
- [ ] **Step 5: commit** `feat: first-time setup`.

### Task 4: Sign-in, lock, guest and power

**Files:**
- Create: `src/system/Login.tsx` (+ css)
- Modify: `src/shell/{Spine,Menu,DesktopEvents,keys}`, `src/apps/settings/App.tsx` (session rows), `src/store/shell.ts` (stash for guest)
- Test: `src/features/session/store.test.ts`, `e2e/phase3a.spec.ts`

**Interfaces consumed:** `attempt`, `useSession.{lock,unlock,signOut,guest,power}`.

- [ ] **Step 1: failing tests:** unit: three `wrong` entries give `paused` then `ok` is refused until the scheduler passes 8000 ms; `guest()` stashes `sets` and History and `signOut('login')` restores them. e2e: `Ctrl Alt L` and Spine menu `Lock` show the lock screen, a waiting AI plan stays unapproved after pressing Enter and Space on it, `Unlock` then password `abcd` returns to the same windows and the plan still waiting; `?scene=login` user list `Studio` opens Recovery `profile`; `Guest` shows an empty desktop and `Sign out` brings the windows back; the power menu offers Sleep, Restart, Shut down, Recovery and asks to confirm Restart when a run is active; Settings `Lock now`, `Sign out`, `Restart`, `Recovery` buttons work; Reset demo setup also clears `mosaic.setup.v1`.
- [ ] **Step 2: run, expect FAIL.**
- [ ] **Step 3: implement** per `SysLogin` for `login` and `lock` modes (demo line, show/hide secret, `role=alert` error, lock-preview sample rows labelled `Sample`, hide-for-now, accessibility panel). Lock and sign-in call the same `attempt`. `Ctrl Alt L` is added to the key dispatcher and works only while the desktop has focus; Spine menu keeps an on-screen control.
- [ ] **Step 4: run, expect PASS.**
- [ ] **Step 5: commit** `feat: sign-in, lock and guest`.

### Task 5: Recovery, sleep and off

**Files:**
- Create: `src/system/Recovery.tsx` (+ css)
- Test: `src/features/session/store.test.ts`, `e2e/phase3a.spec.ts`

**Interfaces consumed:** `useSession.recover`.

- [ ] **Step 1: failing tests:** unit: `recover('safe')` gives `mode: 'safe'`, empty windows and `ai: 'off'`; `recover('fresh')` empties windows only; `recover('retry')` stays in recovery with reason `profile`. e2e: `?scene=recovery` reason switcher changes title and facts; `Open recovery settings` tools toggle and their note says nothing is deleted; sleep shows `Asleep. Your session is kept.` with `Wake` focused and Wake returns to lock; Shut down shows `The computer is off.`.
- [ ] **Step 2: run, expect FAIL.**
- [ ] **Step 3: implement** per `SysRecovery` (three reasons, options per reason, two simulated tools labelled `would be used`, dark screens for asleep and off).
- [ ] **Step 4: run, expect PASS.**
- [ ] **Step 5: commit** `feat: recovery, sleep and off`.

### Task 6: Acceptance

**Files:**
- Modify: `e2e/{scenes,phase3a}.spec.ts`, `e2e/desktop.spec.ts` (remove the `Not built yet (Phase 3)` expectations that now work: session items), `README.md`, `docs/superpowers/HANDOFF` not needed.

- [ ] **Step 1:** axe on each of the 11 session scenes in both themes (`?scene=<id>` plus the theme override); both Reduce settings (app setting and `prefers-reduced-motion`) give no animation on Boot and no blur.
- [ ] **Step 2:** full keyboard run from `?scene=startup` to a usable desktop, then lock, unlock, sign out, sign in (extend Task 3's test).
- [ ] **Step 3:** compare each scene with `design/screens/` at 1440 × 900, motion off, and `profile` at 1280 × 800; list differences by severity and fix them.
- [ ] **Step 4:** run the whole gate. Expected: lint, typecheck, unit, build and e2e all pass.
- [ ] **Step 5: commit** `test: phase 3a acceptance`.

## Not in 3a
Notifications, banners, quick settings, Focus, night light and keyboard rows in Settings, lock-screen previews from the real notification list (3b). Real persistence of History (still later).

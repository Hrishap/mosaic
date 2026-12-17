import { create } from 'zustand'
import { appScheduler, useShell } from '../../store/shell'
import { usePreferences } from '../../store/preferences'
import { SPACE_IDS } from '../../shell/fixtures'
import type { Scheduler } from '../../sim/scheduler'
import { useMemory } from '../memory/store'
import { useModes } from '../modes/store'
import { useNotify } from '../notify/store'
import { useQuick } from '../quick/store'
import { useAgents } from '../agents/store'
import { useRooms } from '../rooms/store'
import { useAI } from '../ai/store'
import { useHistory } from '../history/store'
import type { Prefs } from '../preferences/engine'
import { useSafe } from '../safe/store'
import { useSoftware } from '../software/store'
import { attempt, BLANK, parseSetup, PAUSE_MS, PROTECTED, SAMPLE, serializeSetup, STEPS, type Attempt, type Phase, type Profile, type Reason, type SceneSession, type Step } from './engine'

const KEY = 'mosaic.setup.v1'
const FADE_MS = 460
type Storage_ = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
type Stash = { sets: ReturnType<typeof useShell.getState>['sets']; entries: ReturnType<typeof useHistory.getState>['entries']; seq: number; ai: Prefs['ai'] }

export type SessionState = {
  phase: Phase; step: Step; reached: number; done: boolean; profile: Profile; grant: string[]; provider: string | null; aiSkipped: boolean
  mode: 'guest' | 'safe' | null; reason: Reason; leaving: boolean; own: boolean; paused: boolean; hold: boolean; editing: boolean
}
type Actions = {
  load(scene: SceneSession | null): void
  toPhase(p: Phase, patch?: Partial<SessionState>): void
  bootDone(): void
  go(step: Step): void
  setProfile(patch: Partial<Profile>): void
  setEditing(on: boolean): void
  setGrant(paths: string[]): void
  setProvider(id: string | null): void
  skipAI(on: boolean): void
  finish(): void
  lock(): void
  unlock(): void
  signOut(to: 'login' | 'boot' | 'off'): void
  guest(): void
  power(a: 'sleep' | 'restart' | 'off' | 'recovery'): void
  recover(a: 'safe' | 'fresh' | 'restart' | 'login' | 'wake' | 'retry'): void
  trySecret(secret: string): Attempt
  reset(): void
}

const browserStorage = (): Storage_ | undefined => {
  try { return typeof window !== 'undefined' ? window.localStorage : undefined } catch { return undefined }
}

export function createSessionStore(scheduler: Scheduler, storage?: Storage_) {
  let entryPrefs: Prefs | null = null // preferences when setup began: leaving setup unfinished returns to them
  let stash: Stash | null = null // the person's windows and history while a guest or safe visit lasts
  let fade = 0, pause = 0, tries = 0

  return create<SessionState & Actions>()((set, get) => {
    const prefsNow = (): Prefs => { const { set: _s, reset: _r, ...p } = usePreferences.getState(); return p } // eslint-disable-line @typescript-eslint/no-unused-vars
    const save = () => {
      const s = get()
      if (!s.own || !storage) return
      try { storage.setItem(KEY, serializeSetup({ done: s.done, step: s.step, reached: s.reached, profile: s.profile, grant: s.grant, provider: s.provider, aiSkipped: s.aiSkipped })) } catch { /* storage blocked: still runs, unsaved */ }
    }
    const patch = (p: Partial<SessionState>) => { set(p); save() }
    const stopWork = () => { useAI.getState().interrupt(); useSafe.getState().stop(); useNotify.getState().idle(); useQuick.getState().idle(); useSoftware.getState().idle(); useMemory.getState().idle(); useModes.getState().idle(); useAgents.getState().idle(); useRooms.getState().idle() }
    const restoreEntryPrefs = () => {
      if (!entryPrefs) return
      usePreferences.getState().set(entryPrefs)
      entryPrefs = null
    }
    const enterSetup = () => { entryPrefs ??= prefsNow() }
    const hide = (ai?: 'off') => {
      stash ??= { sets: useShell.getState().sets, entries: useHistory.getState().entries, seq: useHistory.getState().seq, ai: usePreferences.getState().ai }
      useShell.setState({ sets: Object.fromEntries(SPACE_IDS.map((k) => [k, []])) as unknown as Stash['sets'], layer: null, panel: null, menu: null })
      useHistory.setState({ entries: [], seq: stash.seq })
      useNotify.getState().visit()
      useQuick.getState().visit()
      useSoftware.getState().visit()
      useMemory.getState().visit()
      useModes.getState().visit()
      useAgents.getState().visit()
      useRooms.getState().visit()
      if (ai) usePreferences.setState({ ai }) // not persisted: a reload returns to the saved choice
    }
    const unhide = () => {
      if (!stash) return
      useSoftware.getState().leave() // before the windows: the sweep would close those of apps the visit lacks
      useShell.setState({ sets: stash.sets })
      useHistory.setState({ entries: stash.entries, seq: stash.seq })
      usePreferences.setState({ ai: stash.ai })
      useNotify.getState().leave()
      useQuick.getState().leave()
      useMemory.getState().leave()
      useModes.getState().leave()
      useAgents.getState().leave()
      useRooms.getState().leave()
      stash = null
    }
    const clearTimers = () => { scheduler.cancel(fade); scheduler.cancel(pause); tries = 0 }
    const go = (phase: Phase, p: Partial<SessionState> = {}) => {
      clearTimers()
      if (get().phase === 'setup' && phase !== 'setup' && phase !== 'desktop') restoreEntryPrefs()
      if (phase === 'setup') enterSetup()
      set({ phase, leaving: false, paused: false, ...p })
      save()
    }

    return {
      phase: 'desktop', step: 'welcome', reached: 0, done: true, profile: { ...SAMPLE }, grant: [], provider: null, aiSkipped: false,
      mode: null, reason: 'startup', leaving: false, own: false, paused: false, hold: false, editing: false,

      load(scene) {
        clearTimers(); entryPrefs = null; unhide()
        const base = { hold: false, editing: false, step: 'welcome' as Step, reached: 0, grant: [] as string[], provider: null, aiSkipped: false, mode: null, leaving: false, paused: false, reason: 'startup' as Reason }
        if (!scene) return set({ ...base, phase: 'desktop', done: true, profile: { ...SAMPLE }, own: false })
        const saved = scene.fresh ? parseSetup((() => { try { return storage?.getItem(KEY) ?? null } catch { return null } })()) : null
        if (scene.fresh) {
          if (saved?.done) return set({ ...base, ...saved, phase: 'login', own: true })
          set({ ...base, ...(saved ?? { done: false, profile: { ...BLANK } }), phase: 'boot', own: true })
          return
        }
        const early = scene.phase === 'setup' && scene.step !== 'perms' && scene.step !== 'review'
        const idx = scene.step ? STEPS.indexOf(scene.step) : 0
        set({ ...base, phase: scene.phase, step: scene.step ?? 'welcome', reached: Math.max(0, idx - 1), grant: scene.phase === 'setup' ? (early ? [] : ['~/Projects', '~/Notes']) : [], reason: scene.reason ?? 'startup', hold: !!scene.hold, done: scene.phase !== 'setup', profile: { ...SAMPLE }, own: false })
        if (scene.phase === 'setup') enterSetup()
      },
      toPhase: (p, extra) => go(p, extra),
      bootDone: () => go(get().done ? 'login' : 'setup'),
      go(step) {
        const n = STEPS.indexOf(step)
        patch({ step, reached: Math.max(get().reached, n) })
      },
      setProfile: (p) => patch({ profile: { ...get().profile, ...p } }),
      setEditing: (editing) => set({ editing }),
      setGrant: (paths) => patch({ grant: paths.filter((x) => x !== PROTECTED) }),
      setProvider: (provider) => patch({ provider }),
      skipAI: (aiSkipped) => patch({ aiSkipped }),
      finish() {
        const s = get()
        const u = s.profile
        if (s.phase !== 'setup' || s.leaving || !u.name.trim() || !u.username || !u.secretSet) return
        if (s.aiSkipped) usePreferences.getState().set({ ai: 'off' })
        entryPrefs = null // the previewed choices are now the person's
        useMemory.getState().adopt(s.grant)
        useHistory.getState().record({ cat: 'System', title: 'Finished first-time setup', detail: `${u.name.trim()} · ${s.grant.length} folder${s.grant.length === 1 ? '' : 's'} selected`, before: 'New profile', after: 'Setup complete', can: false, why: 'Change any choice in Settings, or reset the demo setup there.' })
        patch({ done: true, editing: false })
        const arrive = () => {
          set({ phase: 'desktop', leaving: false })
          scheduler.after(60, () => useShell.getState().say(`Welcome, ${u.name.trim()}`, 'Your desktop is ready. It shows sample workspaces for this demo.', 'mint'))
        }
        if (usePreferences.getState().motion === 'off') return arrive()
        set({ leaving: true })
        fade = scheduler.after(FADE_MS, arrive)
      },
      lock() {
        if (get().phase !== 'desktop') return
        if (get().mode === 'guest') return get().signOut('login')
        go('lock')
      },
      unlock: () => { if (get().phase === 'lock') go('desktop') },
      signOut(to) {
        stopWork()
        unhide()
        go(to, { mode: null })
      },
      guest() {
        stopWork()
        hide()
        go('desktop', { mode: 'guest' })
      },
      power(a) {
        if (a === 'sleep') return go('asleep')
        if (a === 'restart') { get().signOut('boot'); return useSoftware.getState().restarted() } // after the visit is left, so it reaches the person's own
        if (a === 'off') return get().signOut('off')
        go('recovery', { reason: 'startup' })
      },
      recover(a) {
        if (a === 'wake') return go(get().done ? 'lock' : 'setup')
        if (a === 'retry') return go('recovery', { reason: 'profile' })
        if (a === 'restart') return get().power('restart')
        if (a === 'login') return get().signOut(get().done ? 'login' : 'boot')
        stopWork()
        if (a === 'safe') { hide('off'); return go('desktop', { mode: 'safe' }) }
        hide() // fresh: empty windows; the preferences and History stay as they were
        if (stash) { usePreferences.setState({ ai: stash.ai }); useHistory.setState({ entries: stash.entries, seq: stash.seq }) }
        useNotify.getState().leave(); useQuick.getState().leave(); useSoftware.getState().leave(); useMemory.getState().leave(); useModes.getState().leave(); useAgents.getState().leave(); useRooms.getState().leave()
        go('desktop', { mode: null })
        stash = null
      },
      trySecret(secret) {
        const s = get()
        if (s.paused) return { ok: false, tries: 0, paused: true, message: 'Wait a moment before trying again.' }
        const r = attempt(tries, secret, s.profile.method)
        if (r.ok) { tries = 0; if (s.phase === 'login' || s.phase === 'lock') go('desktop'); return r }
        tries = r.tries
        if (r.paused) {
          set({ paused: true })
          pause = scheduler.after(PAUSE_MS, () => set({ paused: false }))
        }
        return r
      },
      reset() {
        clearTimers()
        try { storage?.removeItem(KEY) } catch { /* nothing stored or blocked */ }
        entryPrefs = null; stash = null
        useSoftware.getState().leave()
        useMemory.getState().leave()
        useModes.getState().leave()
        useAgents.getState().leave()
        useRooms.getState().leave()
        set({ phase: 'desktop', step: 'welcome', reached: 0, done: true, profile: { ...SAMPLE }, grant: [], provider: null, aiSkipped: false, mode: null, own: false, leaving: false, paused: false, editing: false })
      },
    }
  })
}

export const useSession = createSessionStore(appScheduler, browserStorage())

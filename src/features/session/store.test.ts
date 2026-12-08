import { beforeEach, describe, expect, it } from 'vitest'
import { createManualScheduler, type Scheduler } from '../../sim/scheduler'
import { usePreferences } from '../../store/preferences'
import { swapScheduler, useShell } from '../../store/shell'
import { useAI } from '../ai/store'
import { useHistory } from '../history/store'
import { index } from '../memory/engine'
import { useMemory } from '../memory/store'
import { useSafe } from '../safe/store'
import { useSoftware, watchWindows } from '../software/store'
import { BLANK, SAMPLE } from './engine'
import { createSessionStore, useSession } from './store'

const initial = { history: useHistory.getState(), shell: useShell.getState() }
let sched: Scheduler
let mem: Map<string, string>
let ses: ReturnType<typeof createSessionStore>
const s = () => ses.getState()
const setupEntries = () => useHistory.getState().entries.filter((e) => e.title === 'Finished first-time setup')
const fresh = (p: Partial<ReturnType<typeof s>> = {}) => ses.setState({ phase: 'setup', step: 'review', done: false, own: true, profile: { ...SAMPLE }, ...p })

beforeEach(() => {
  useHistory.setState(initial.history, true)
  useShell.setState(initial.shell, true)
  usePreferences.getState().reset()
  mem = new Map()
  sched = createManualScheduler()
  swapScheduler(sched)
  useSoftware.getState().reset()
  useMemory.getState().leave()
  useMemory.getState().scene(null)
  useShell.setState(initial.shell, true) // the reset above leaves a toast
  ses = createSessionStore(sched, { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v), removeItem: (k) => void mem.delete(k) })
})

describe('session store', () => {
  it('finish records one System entry, saves no secret and reaches the desktop after the fade', () => {
    fresh()
    s().finish()
    s().finish()
    expect(setupEntries()).toHaveLength(1)
    expect(setupEntries()[0]).toMatchObject({ cat: 'System', can: false })
    expect(s().phase).toBe('setup')
    sched.step(460)
    expect(s().phase).toBe('desktop')
    expect(s().done).toBe(true)
    const saved = mem.get('mosaic.setup.v1') ?? ''
    expect(saved).toContain('"done":true')
    expect(saved).not.toMatch(/"password":|"pin":|"secret":/)
  })

  it('finish needs a complete profile', () => {
    fresh({ profile: { ...BLANK } })
    s().finish()
    expect(s().phase).toBe('setup')
    expect(setupEntries()).toHaveLength(0)
  })

  it('motion off skips the fade', () => {
    usePreferences.getState().set({ motion: 'off' })
    fresh()
    s().finish()
    expect(s().phase).toBe('desktop')
  })

  it('leaving setup unfinished restores the preferences from entry', () => {
    usePreferences.getState().set({ theme: 'dark' })
    s().load({ phase: 'setup', step: 'look' })
    usePreferences.getState().set({ theme: 'light', scale: 125 })
    s().recover('restart')
    expect(usePreferences.getState()).toMatchObject({ theme: 'dark', scale: 100 })
    expect(s().phase).toBe('boot')
  })

  it('finishing setup keeps the previewed preferences', () => {
    s().load({ phase: 'setup', step: 'review' })
    ses.setState({ profile: { ...SAMPLE } })
    usePreferences.getState().set({ theme: 'light' })
    s().finish()
    sched.step(460)
    expect(usePreferences.getState().theme).toBe('light')
  })

  it('never lets the protected folder into the grant', () => {
    s().setGrant(['~/Notes', '~/.ssh'])
    expect(s().grant).toEqual(['~/Notes'])
  })

  it('lock keeps the session, unlock returns to the desktop', () => {
    s().load(null)
    s().lock()
    expect(s().phase).toBe('lock')
    s().unlock()
    expect(s().phase).toBe('desktop')
  })

  it('sign out stops an AI run and a Safe Space run', () => {
    s().load(null)
    useAI.getState().load('prepare')
    useAI.getState().approve()
    useSafe.getState().run()
    s().signOut('login')
    expect(useAI.getState().phase).not.toBe('running')
    expect(useSafe.getState().phase).not.toBe('running')
    expect(s().phase).toBe('login')
  })

  it('guest hides the person\'s windows and history, sign out brings them back', () => {
    s().load(null)
    const sets = useShell.getState().sets
    const entries = useHistory.getState().entries
    s().guest()
    expect(s().mode).toBe('guest')
    expect(Object.values(useShell.getState().sets).flat()).toHaveLength(0)
    expect(useHistory.getState().entries).toHaveLength(0)
    s().signOut('login')
    expect(useShell.getState().sets).toEqual(sets)
    expect(useHistory.getState().entries).toEqual(entries)
    expect(s().mode).toBeNull()
  })

  it('safe startup mode empties windows and turns AI off, then restart restores', () => {
    s().load(null)
    s().recover('safe')
    expect(s()).toMatchObject({ mode: 'safe', phase: 'desktop' })
    expect(usePreferences.getState().ai).toBe('off')
    expect(Object.values(useShell.getState().sets).flat()).toHaveLength(0)
    s().recover('restart')
    expect(usePreferences.getState().ai).toBe('local')
    expect(Object.values(useShell.getState().sets).flat().length).toBeGreaterThan(0)
  })

  it('fresh session empties windows only', () => {
    s().load(null)
    s().recover('fresh')
    expect(Object.values(useShell.getState().sets).flat()).toHaveLength(0)
    expect(usePreferences.getState().ai).toBe('local')
    expect(s().mode).toBeNull()
  })

  it('a guest visit keeps their own installed windows', () => {
    const stop = watchWindows() // the sweep is what would close them if the apps came back after the windows
    useSoftware.getState().install('obsidian'); sched.step(20_000); useSoftware.getState().open('obsidian')
    useSession.getState().guest(); expect(useSoftware.getState().apps.obsidian).toBeUndefined()
    useSession.getState().signOut('login')
    expect(useShell.getState().sets.dev.some((w) => w.app === 'x-obsidian')).toBe(true)
    stop()
  })

  it('a download stops on sign out; a restart clears what waited for it', () => {
    useSoftware.getState().install('obsidian'); useSoftware.setState({ restart: true, stale: { vlc: 'Reopen' } })
    s().signOut('login')
    expect(useSoftware.getState().jobs).toEqual({})
    s().recover('restart')
    expect(useSoftware.getState()).toMatchObject({ restart: false, stale: {} })
  })

  it('a fresh session and a reset give the person their own apps back', () => {
    useSoftware.getState().pin('vlc')
    s().recover('fresh')
    expect(useSoftware.getState().apps.vlc!.pin).toBe(true)
    s().guest()
    expect(useSoftware.getState().apps.vlc!.pin).toBe(false)
    s().reset()
    expect(useSoftware.getState().apps.vlc!.pin).toBe(true)
  })

  it('finishing setup with no folders empties Memory; chosen folders are all it reads', () => {
    fresh({ grant: ['~/Notes'] })
    s().finish()
    expect(useMemory.getState().src.map((x) => x.path)).toEqual(['~/Notes'])
    sched.step(460)
    fresh({ grant: [] })
    s().finish()
    expect(useMemory.getState().src).toEqual([])
    expect(index(useMemory.getState())).toEqual([])
  })

  // No page loads straight into a visit (the mode is never stored), so these are the two ways in.
  it.each([['guest', { phase: 'login' }], ['safe', { phase: 'recovery', reason: 'startup' }]] as const)('a %s start from a loaded page shows an empty Memory until it is left', (kind, scene) => {
    s().load(scene)
    useMemory.getState().revoke('projects')
    const own = useMemory.getState().src
    if (kind === 'guest') s().guest()
    else s().recover('safe')
    expect(useMemory.getState().src).toEqual([])
    s().signOut('login')
    expect(useMemory.getState().src).toEqual(own)
  })

  it('a fresh session and a reset give the person their own Memory back; sign out stops its scan', () => {
    const own = () => useMemory.getState().src.length
    const n = own()
    s().recover('safe'); s().recover('fresh')
    expect(own()).toBe(n)
    s().guest(); s().reset()
    expect(own()).toBe(n)
    useMemory.getState().scan('projects')
    s().signOut('login')
    sched.step(20_000)
    expect(useMemory.getState().src.find((x) => x.id === 'projects')!.scan).toBe(0)
  })

  it('retry stays in recovery with the profile reason', () => {
    s().load({ phase: 'recovery', reason: 'startup' })
    s().recover('retry')
    expect(s()).toMatchObject({ phase: 'recovery', reason: 'profile' })
  })

  it('sleep, wake, and shut down', () => {
    s().load(null)
    s().power('sleep')
    expect(s().phase).toBe('asleep')
    s().recover('wake')
    expect(s().phase).toBe('lock')
    s().power('off')
    expect(s().phase).toBe('off')
  })

  it('a scene never writes storage; the startup scene does', () => {
    s().load({ phase: 'setup', step: 'profile' })
    s().setProfile({ name: 'Ana' })
    expect(mem.size).toBe(0)
    s().load({ phase: 'boot', fresh: true })
    s().setProfile({ name: 'Ana' })
    expect(mem.get('mosaic.setup.v1')).toContain('Ana')
  })

  it('the startup scene resumes saved progress and goes to sign-in once done', () => {
    mem.set('mosaic.setup.v1', JSON.stringify({ v: 1, done: true, step: 'review', reached: 4, user: { name: 'Ana', username: 'ana', secretSet: true } }))
    s().load({ phase: 'boot', fresh: true })
    expect(s()).toMatchObject({ phase: 'login', done: true })
    expect(s().profile.name).toBe('Ana')
  })

  it('reset clears the saved setup', () => {
    s().load({ phase: 'boot', fresh: true })
    s().setProfile({ name: 'Ana' })
    s().reset()
    expect(mem.has('mosaic.setup.v1')).toBe(false)
  })

  it('three failed sign-ins pause entry for 8 seconds', () => {
    s().load({ phase: 'login' })
    for (let i = 0; i < 3; i++) s().trySecret('wrong')
    expect(s().paused).toBe(true)
    expect(s().trySecret('abcd')).toEqual({ ok: false, tries: 0, paused: true, message: 'Wait a moment before trying again.' })
    expect(s().phase).toBe('login')
    sched.step(8000)
    expect(s().paused).toBe(false)
    expect(s().trySecret('abcd')).toEqual({ ok: true })
    expect(s().phase).toBe('desktop')
  })
})

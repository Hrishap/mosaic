import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createManualScheduler, type Scheduler } from '../../sim/scheduler'
import { initialShell } from '../../shell/scenes'
import { swapScheduler, useShell } from '../../store/shell'
import { undoEntry } from '../../store/undo'
import { useHistory } from '../history/store'
import { useNotify } from '../notify/store'
import { createSoftwareStore, useSoftware, watchWindows } from './store'

const memory = () => {
  const data = new Map<string, string>()
  return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) }
}
const initialHistory = useHistory.getState()
const titles = () => useHistory.getState().entries.map((e) => e.title)
const notes = () => useNotify.getState().list.map((n) => n.title)
const running = (app: string) => Object.values(useShell.getState().sets).some((l) => l.some((w) => w.app === app))

let sched: Scheduler
let storage: ReturnType<typeof memory>
let net: { online: boolean; visiting: boolean }
let s: ReturnType<typeof createSoftwareStore>

beforeEach(() => {
  sched = createManualScheduler()
  swapScheduler(sched)
  storage = memory()
  net = { online: true, visiting: false }
  s = createSoftwareStore(sched, storage, { online: () => net.online, visiting: () => net.visiting })
  useHistory.setState(initialHistory, true)
  useNotify.getState().reset()
  useShell.getState().applyScene(initialShell())
  useSoftware.getState().reset()
})

describe('jobs', () => {
  it('two install presses make one job and one History entry', () => {
    s.getState().install('obsidian'); s.getState().install('obsidian'); sched.step(20_000)
    expect(titles().filter((t) => t === 'Installed Obsidian')).toHaveLength(1)
    expect(useHistory.getState().entries[0]).toMatchObject({ cat: 'Software', can: false })
    expect(notes()).toContain('Obsidian installed')
    expect(s.getState().jobs).toEqual({})
  })
  it('cancel stops the job and records nothing', () => {
    const before = titles()
    s.getState().install('obsidian'); sched.step(300); s.getState().cancel('obsidian'); sched.step(20_000)
    expect(s.getState().apps.obsidian).toBeUndefined()
    expect(titles()).toEqual(before)
  })
  it('idle cancels every job', () => {
    s.getState().install('obsidian'); s.getState().updateAll(); s.getState().idle(); sched.step(20_000)
    expect(s.getState().apps.obsidian).toBeUndefined()
    expect(s.getState().apps.vlc!.ver).toBe('3.0.21')
    expect(s.getState().jobs).toEqual({})
  })
  it('a lost network fails the job, says so and changes nothing', () => {
    s.getState().install('obsidian'); net.online = false; sched.step(20_000)
    expect(s.getState().apps.obsidian).toBeUndefined()
    expect(titles()[0]).toBe('Install failed: Obsidian')
    expect(notes()).toContain('Obsidian: install failed')
  })
  it('an update of a running app asks for a reopen, and reopening clears it', () => {
    s.getState().open('vlc'); s.getState().update('vlc'); sched.step(20_000)
    expect(s.getState().stale.vlc).toBe('Updated. Reopen to use 3.0.23.')
    expect(useHistory.getState().entries[0]).toMatchObject({ title: 'Updated VLC', detail: '3.0.21 → 3.0.23 · simulated', can: false })
    s.getState().reopen('vlc')
    expect(s.getState().stale.vlc).toBeUndefined()
    expect(useShell.getState().toast?.title).toBe('VLC reopened')
  })
  it('an update of a closed app needs no reopen; a kernel update needs a restart', () => {
    s.getState().update('vlc'); s.getState().update('kernel'); sched.step(20_000)
    expect(s.getState()).toMatchObject({ stale: {}, done: { vlc: true, kernel: true }, restart: true })
    expect(notes()).toContain('Restart to finish updating Linux kernel')
    s.getState().restarted()
    expect(s.getState()).toMatchObject({ stale: {}, restart: false })
  })
  it('disabling a source stops its jobs for good', () => {
    s.getState().install('obsidian'); s.getState().source('flathub'); sched.step(20_000)
    expect(s.getState().apps.obsidian).toBeUndefined()
    expect(titles()[0]).toBe('Disabled Flathub')
  })
})

describe('apps', () => {
  it('close shuts the app window and drops its reopen note', () => {
    s.getState().open('vlc')
    s.getState().update('vlc')
    for (let i = 0; i < 40; i++) (sched as ReturnType<typeof createManualScheduler>).step(260)
    expect(s.getState().stale.vlc).toBeDefined()
    s.getState().close('vlc')
    expect(running('x-vlc')).toBe(false)
    expect(s.getState().stale.vlc).toBeUndefined()
  })
  it('open marks the app as used, and opens the window', () => {
    s.getState().install('obsidian'); sched.step(20_000); s.getState().open('obsidian')
    expect(s.getState().apps.obsidian).toMatchObject({ used: 'Just now', recent: 11 })
    expect(s.getState().fresh.obsidian).toBeUndefined()
    expect(running('x-obsidian')).toBe(true)
    s.getState().open('git') // no window to open
    expect(running('x-git')).toBe(false)
  })
  it('a fifth Spine pin is refused with a reason', () => {
    for (const id of ['firefox', 'libreoffice', 'vlc', 'gimp', 'git'] as const) s.getState().pin(id)
    expect(s.getState().apps.git!.pin).toBe(false)
    expect(useShell.getState().toast).toMatchObject({ title: 'The Spine is full', body: 'It holds four pinned applications. Unpin one first.' })
  })
})

describe('what is kept', () => {
  it('a scene or a visit writes nothing; own data returns on leave', () => {
    s.getState().load('store'); s.getState().pin('firefox')
    expect(storage.data.size).toBe(0)
    s.getState().load(null); s.getState().pin('vlc')
    const kept = storage.data.get('mosaic.software.v1')
    const apps = s.getState().apps
    s.getState().visit()
    expect(s.getState().apps.vlc!.pin).toBe(false)
    s.getState().install('obsidian'); sched.step(20_000)
    s.getState().install('anki'); s.getState().leave(); sched.step(20_000) // a visit's job never lands in own data
    expect(s.getState().apps).toEqual(apps)
    expect(storage.data.get('mosaic.software.v1')).toBe(kept)
  })
  it('a pin made while visiting writes nothing', () => {
    net.visiting = true; s.getState().pin('vlc')
    expect(s.getState().apps.vlc!.pin).toBe(true)
    expect(storage.data.size).toBe(0)
  })
  it('a reset during a visit leaves the person’s own data alone', () => {
    s.getState().pin('vlc')
    const kept = storage.data.get('mosaic.software.v1')
    net.visiting = true; s.getState().visit(); s.getState().reset(); s.getState().leave(); net.visiting = false
    expect(s.getState().apps.vlc!.pin).toBe(true)
    expect(storage.data.get('mosaic.software.v1')).toBe(kept)
  })
  it('loads stored data, and each scene its view', () => {
    s.getState().pin('vlc')
    const next = createSoftwareStore(sched, storage)
    expect(next.getState().apps.vlc!.pin).toBe(true)
    next.getState().load('storePerms')
    expect(next.getState().view).toMatchObject({ tab: 'permissions', perm: 'firefox' })
    expect(next.getState().apps.vlc!.pin).toBe(false)
  })
})

describe('with the desktop', () => {
  let stop: () => void
  beforeEach(() => { stop = watchWindows() })
  afterEach(() => stop())

  it('a permission change can be undone, and not after uninstall', () => {
    const app = useSoftware.getState
    app().perm('firefox', 'network'); const id = useHistory.getState().entries[0].id
    expect(titles()[0]).toBe('Blocked network for Firefox')
    expect(undoEntry(id)).toEqual({ ok: true }); expect(app().apps.firefox!.off.network).toBeFalsy()
    app().perm('firefox', 'network'); const again = useHistory.getState().entries[0].id
    app().uninstall('firefox')
    expect(undoEntry(again)).toEqual({ ok: false, error: 'Firefox is no longer installed.' })
    expect(useHistory.getState().entries.find((e) => e.id === again)!.undone).toBe(false)
  })
  it('uninstall closes its windows in every workspace, and nothing can bring one back', () => {
    useSoftware.getState().open('vlc')
    useShell.getState().setSpace('study'); useSoftware.getState().open('vlc')
    const saved = useShell.getState().sets.dev
    expect(saved.some((w) => w.app === 'x-vlc')).toBe(true)
    useSoftware.getState().uninstall('vlc')
    expect(running('x-vlc')).toBe(false)
    useShell.getState().setLayout('dev', saved)
    expect(running('x-vlc')).toBe(false)
  })
  it('a snapshot window of an uninstalled app is named as missing, and no timer outlives the restore', () => {
    const [a, b] = useShell.getState().snaps.dev[2].wins
    useShell.setState({ snaps: { ...useShell.getState().snaps, dev: [{ name: 'Old', when: '', missing: [], wins: [{ ...a, app: 'x-obsidian' }, a, b] }] } })
    useShell.getState().restore('dev', 0)
    expect(useShell.getState().toast).toMatchObject({ title: 'Restored with 1 missing: Old', body: 'Not available: Obsidian.' })
    useShell.getState().close(b.app) // lands the restore first; a stray stagger timer would bring the window back
    sched.step(1000)
    expect(useShell.getState().sets.dev.map((w) => w.app)).toEqual([a.app])
  })
  it('reset closes every installed-app window', () => {
    useSoftware.getState().open('vlc'); useSoftware.getState().reset()
    expect(running('x-vlc')).toBe(false)
    expect(useSoftware.getState().view.tab).toBe('sources')
  })
})

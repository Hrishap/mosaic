import { beforeEach, describe, expect, it } from 'vitest'
import { createManualScheduler, type Scheduler } from '../../sim/scheduler'
import { initialShell } from '../../shell/scenes'
import { useIntent } from '../../store/intent'
import { swapScheduler, useShell } from '../../store/shell'
import { useHistory } from '../history/store'
import { useNotify } from '../notify/store'
import { index } from './engine'
import { createMemoryStore } from './store'

const KEY = 'mosaic.memory.v1'
const memory = () => {
  const data = new Map<string, string>()
  return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) }
}
const initialHistory = useHistory.getState()
const added = () => useHistory.getState().entries.slice(0, useHistory.getState().entries.length - initialHistory.entries.length)
const toast = () => useShell.getState().toast
const open = (app: string) => Object.values(useShell.getState().sets).some((l) => l.some((w) => w.app === app))

let sched: Scheduler
let timers: number
let storage: ReturnType<typeof memory>
let visiting: boolean
let s: ReturnType<typeof createMemoryStore>
const m = () => s.getState()
const ids = () => index(m()).map((f) => f.id)
const run = () => { for (let i = 0; i < 20; i++) sched.step(1300) }

beforeEach(() => {
  const manual = createManualScheduler()
  const live = new Set<number>()
  // Counts the memory store's own pending timers.
  sched = {
    after(ms, fn) { const id: number = manual.after(ms, () => { live.delete(id); timers = live.size; fn() }); live.add(id); timers = live.size; return id },
    cancel(id) { manual.cancel(id); live.delete(id); timers = live.size },
    step: (ms) => manual.step(ms),
  }
  timers = 0
  swapScheduler(createManualScheduler())
  storage = memory()
  visiting = false
  s = createMemoryStore(sched, storage, { visiting: () => visiting })
  useHistory.setState(initialHistory, true)
  useNotify.getState().reset()
  useShell.getState().applyScene(initialShell())
})

describe('setup', () => {
  it('adopt([]) leaves Memory empty', () => {
    m().adopt([])
    expect(m()).toMatchObject({ src: [], colls: [], excl: [], act: [] })
  })
  it('adopt keeps only the chosen folders', () => {
    m().adopt(['~/Notes'])
    expect(m().src.map((x) => x.path)).toEqual(['~/Notes'])
    expect(index(m()).length).toBeGreaterThan(0)
    expect(index(m()).every((f) => f.path.startsWith('~/Notes/'))).toBe(true)
    expect(m().act.length).toBeGreaterThan(0)
    expect(JSON.stringify(m().act)).not.toContain('~/Projects')
    expect(timers).toBe(0)
  })
  it('adopt allows a folder the sample data had not, and refuses credentials', () => {
    m().adopt(['~/Documents', '~/.aws'])
    expect(m().src.map((x) => x.path)).toEqual(['~/Documents'])
    expect(ids()).toEqual(['draft'])
  })
})

describe('permission', () => {
  it('add scans to 100% only through the scheduler, then the file appears', () => {
    expect(ids()).not.toContain('cache')
    m().add('~/Research/')
    expect(ids()).not.toContain('cache')
    run()
    expect(ids()).toContain('cache')
    expect(added()).toHaveLength(1)
    expect(added()[0]).toMatchObject({ cat: 'System', title: 'Added a folder to Memory', detail: '~/Research', can: false })
    expect(added()[0].why).toBeTruthy()
    expect(timers).toBe(0)
  })
  it('a refused path shows its reason and records nothing', () => {
    m().add('~')
    expect(m().ui.msg).toBe('Choose a folder, not your whole home folder or disk.')
    expect(added()).toEqual([])
    expect(timers).toBe(0)
  })
  it.each([
    ['revoke', () => m().revoke('projects'), 'Revoked a folder permission'],
    ['remove', () => m().remove('projects'), 'Removed a folder from Memory'],
    ['exclude', () => m().exclude('Folder', '~/Projects/'), 'Excluded from Memory'],
    ['deleteIndex', () => m().deleteIndex(), 'Deleted the memory index'],
  ])('%s removes results at once and records one entry', (_, act, title) => {
    expect(ids()).toContain('pulse')
    act()
    expect(ids()).not.toContain('pulse')
    expect(added()).toHaveLength(1)
    expect(added()[0]).toMatchObject({ title, can: false })
    expect(added()[0].why).toBeTruthy()
  })
  it('grant allows and scans; include lifts an exclusion', () => {
    m().grant('documents'); run()
    expect(ids()).toContain('draft')
    m().exclude('File type', '.odt')
    expect(ids()).not.toContain('draft')
    m().include(m().excl.at(-1)!.id)
    expect(ids()).toContain('draft')
    expect(added().map((e) => e.can)).toEqual([false, false, false])
  })
})

describe('scans', () => {
  it('loading starts none; show opens the window and starts one', () => {
    expect(timers).toBe(0)
    m().show({ section: 'sources' })
    expect(open('memory')).toBe(true)
    expect(m().ui.section).toBe('sources')
    expect(timers).toBe(1)
  })
  it('one timer however many actions begin a scan; pause stops progress', () => {
    m().show(); m().scan('shots'); m().grant('documents')
    expect(timers).toBe(1)
    m().pauseAll(); run()
    expect(timers).toBe(0)
    m().resume('notes')
    expect(toast()?.title).toBe('All indexing is paused')
    m().resumeAll(); run()
    expect(m().src.find((x) => x.id === 'notes')!.scan).toBe(100)
    expect(m().src.find((x) => x.id === 'downloads')!.paused).toBe(true)
  })
  it('a finished rebuild notifies once', () => {
    m().deleteIndex(); m().rebuild()
    expect(m()).toMatchObject({ rebuilding: true, deleted: false, indexing: true })
    run()
    expect(m().rebuilding).toBe(false)
    expect(useNotify.getState().list.filter((n) => n.title === 'Memory index rebuilt')).toHaveLength(1)
  })
  it('a demo problem stops the scan and its fix restarts it', () => {
    m().show(); m().setDemo('service')
    expect(timers).toBe(0)
    m().fix()
    expect(m().demo).toBeNull()
    expect(timers).toBe(1)
    expect(toast()?.title).toBe('Search service restarted (simulated)')
    m().setDemo('corrupt'); m().fix()
    expect(m().rebuilding).toBe(true)
  })
})

describe('relations, collections, activity', () => {
  it('relation corrections are kept', () => {
    m().keepRel('r1'); m().removeRel('r2'); m().cycleRelKind('r3', 'Related')
    expect(m().rel).toEqual({ kept: { r1: true, r3: true }, removed: { r2: true }, kind: { r3: 'Implements' } })
    m().restoreRel('r2')
    expect(m().rel.removed).toEqual({})
  })
  it('collections are made, edited and deleted, with the reasons for a refusal', () => {
    m().collNew()
    expect(m().ui.msg).toBe('Type a name first.')
    m().patchUi({ draft: 'devpulse' }); m().collNew()
    expect(m().ui.msg).toBe('A collection with that name exists.')
    m().patchUi({ draft: 'Mine' }); m().collNew()
    const id = m().ui.coll
    const mine = () => m().colls.find((c) => c.id === id)!
    expect(mine()).toMatchObject({ name: 'Mine', items: [] })
    m().collRename(id, ' ')
    expect(m().ui.msg).toBe('A collection needs a name.')
    m().collRename(id, 'Ours'); m().collDesc(id, 'x'); m().collAdd(id, { k: 'file', id: 'pulse' }); m().collAdd(id, { k: 'file', id: 'pulse' })
    m().collLink(id, 'nope')
    expect(m().ui.msg).toBe('Enter a full link that starts with https://')
    m().collLink(id, ' https://a.example.org ')
    expect(mine()).toMatchObject({ name: 'Ours', desc: 'x', items: [{ k: 'file', id: 'pulse' }, { k: 'link', id: 'https://a.example.org' }] })
    m().collRemove(id, 'pulse')
    expect(mine().items).toHaveLength(1)
    m().collDelete(id)
    expect(m().ui.coll).toBe('c1')
    expect(m().colls.some((c) => c.id === id)).toBe(false)
  })
  it('retry marks the row and says the file is still damaged', () => {
    m().retry(3)
    expect(m().act.find((a) => a.id === 3)!.retry).toBe(false)
    expect(m().act[0]).toMatchObject({ file: 'slides-week9.pdf', op: 'Failed' })
  })
})

describe('opening', () => {
  it('opens a file in its own app, or the viewer', () => {
    m().openFile('pulse')
    expect(open('code')).toBe(true)
    expect(useIntent.getState().intent).toMatchObject({ app: 'code', file: 'pulse.ts' })
    m().openFile('auth') // the Notes window holds only the standup note
    expect(m().ui.view).toBe('auth')
    expect(open('viewer')).toBe(true)
  })
  it('a file Memory may not read opens nothing', () => {
    m().revoke('projects'); m().openFile('pulse'); m().reveal('pulse')
    expect(open('viewer')).toBe(false)
    expect(toast()?.title).toBe('File unavailable')
  })
  it('reveal selects the file in Files, or says it is not there', () => {
    m().reveal('auth')
    expect(useIntent.getState().intent).toMatchObject({ app: 'files', id: 'f9' })
    expect(open('files')).toBe(true)
    useIntent.getState().done()
    m().reveal('standup')
    expect(useIntent.getState().intent).toBeNull()
    expect(toast()?.title).toBe('Not in the sample folders')
  })
})

describe('what is kept', () => {
  it('stores changes and reads them back; reset removes the key', () => {
    m().revoke('projects')
    expect(createMemoryStore(sched, storage, { visiting: () => false }).getState().src.find((x) => x.id === 'projects')!.perm).toBe(false)
    m().reset()
    expect(storage.data.has(KEY)).toBe(false)
    expect(ids()).toContain('pulse')
    expect(timers).toBe(0)
  })
  it('a scene writes nothing and starts no scan', () => {
    m().scene('memoryEmpty')
    expect(m().src).toEqual([])
    m().scene('memoryDelete')
    expect(m().ui).toMatchObject({ section: 'privacy', confirm: { kind: 'delete' } })
    expect(timers).toBe(0)
    m().deleteIndex(); m().reset()
    expect(storage.data.size).toBe(0)
  })
  it('a visit during a scan stops it, writes nothing, and leaving restores', () => {
    m().add('~/Research'); sched.step(1300)
    const kept = storage.data.get(KEY)
    const src = m().src
    visiting = true; m().visit()
    expect(timers).toBe(0)
    expect(m()).toMatchObject({ src: [], colls: [], act: [] }) // a guest starts with no folder access
    m().add('~/Notes'); run(); m().add('~/Design/References')
    visiting = false; m().leave()
    expect(timers).toBe(0)
    expect(m().src).toEqual(src)
    expect(storage.data.get(KEY)).toBe(kept)
  })
  it('a reset during a visit leaves the person’s own data alone', () => {
    m().revoke('projects')
    const kept = storage.data.get(KEY)
    visiting = true; m().visit(); m().reset(); m().leave(); visiting = false
    expect(m().src.find((x) => x.id === 'projects')!.perm).toBe(false)
    expect(storage.data.get(KEY)).toBe(kept)
  })
  it('a reset during a visit shows the visit’s empty Memory', () => {
    visiting = true; m().visit(); m().reset()
    expect(m()).toMatchObject({ src: [], colls: [], act: [] })
    expect(toast()?.body).toBe('This visit starts with no folders.')
  })
  it('a scene call during a visit keeps the held data', () => {
    m().revoke('projects')
    visiting = true; m().visit()
    m().scene(null)
    expect(m().src).toEqual([]) // the visit never sees the person’s stored data
    m().scene('memory'); m().leave(); visiting = false
    expect(m().src.find((x) => x.id === 'projects')!.perm).toBe(false)
  })
  it('idle stops the scan', () => {
    m().show(); m().idle()
    expect(timers).toBe(0)
  })
})

describe('a file name in the search box', () => {
  it.each([
    ['revoke', () => m().revoke('downloads')],
    ['remove', () => m().remove('downloads')],
    ['exclude', () => m().exclude('Folder', '~/Downloads')],
    ['delete', () => m().deleteIndex()],
    ['rebuild', () => m().rebuild()],
    ['a damaged index', () => m().setDemo('corrupt')],
  ])('goes after %s', (_, act) => {
    m().patchUi({ q: 'login-flow-v3.png' })
    act()
    expect(m().ui.q).toBe('')
  })
  it('stays while the file is readable, as do other words', () => {
    m().patchUi({ q: 'login-flow-v3.png' })
    m().revoke('shots')
    expect(m().ui.q).toBe('login-flow-v3.png')
    m().patchUi({ q: 'login page' })
    m().revoke('downloads')
    expect(m().ui.q).toBe('login page')
  })
})

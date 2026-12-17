import { beforeEach, describe, expect, it } from 'vitest'
import { createManualScheduler, type Scheduler } from '../../sim/scheduler'
import { swapScheduler, useShell } from '../../store/shell'
import { useRooms } from '../rooms/store'
import { useSoftware } from '../software/store'
import { createNotifyStore } from './store'

let sched: Scheduler
let mem: Map<string, string>
let phase: string
let visit: boolean
let st: ReturnType<typeof createNotifyStore>
const s = () => st.getState()
const d = (title: string, o: object = {}) => s().deliver({ app: 'terminal', title, body: 'b', ...o })

beforeEach(() => {
  sched = createManualScheduler()
  mem = new Map()
  phase = 'desktop'
  visit = false
  st = createNotifyStore(sched, { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v), removeItem: (k) => void mem.delete(k) }, () => phase, () => visit)
})

describe('banners', () => {
  it('show at most 3 and leave after 7000 ms', () => {
    for (let i = 0; i < 12; i++) d('n' + i)
    expect(s().banners).toHaveLength(3)
    expect(s().list.length).toBeLessThanOrEqual(40)
    sched.step(6999)
    expect(s().banners).toHaveLength(3)
    sched.step(1)
    expect(s().banners).toHaveLength(0)
  })
  it('stay when keep is until dismissed', () => {
    s().setRule({ keep: 'until' })
    d('x')
    sched.step(60000)
    expect(s().banners).toHaveLength(1)
  })
  it('an approval or a critical note never leaves on a timer', () => {
    d('ask', { app: 'agent', type: 'approval', priority: 'important' })
    d('crit', { app: 'system', type: 'error', priority: 'critical' })
    sched.step(60000)
    expect(s().banners).toHaveLength(2)
  })
  it('a background note shows no banner; banners off shows none', () => {
    d('bg', { priority: 'background' })
    expect(s().banners).toHaveLength(0)
    s().setRule({ banners: false })
    d('x')
    expect(s().banners).toHaveLength(0)
  })
})

describe('Focus', () => {
  it('holds a normal note without a banner, but not an approval, error or critical', () => {
    s().setFocus(true)
    const a = d('quiet')!, b = d('ask', { app: 'agent', type: 'approval' })!, c = d('err', { type: 'error' })!, e = d('crit', { priority: 'critical', app: 'system' })!
    const by = (id: string) => s().list.find((n) => n.id === id)!
    expect(by(a).held).toBe(true)
    expect([b, c, e].map((i) => by(i).held)).toEqual([false, false, false])
    expect(s().banners).toEqual([e, c, b])
  })
  it('ending Focus releases the held notes and says how many', () => {
    s().setFocus(true)
    d('a'); d('b')
    expect(s().setFocus(false)).toBe(2)
    expect(s().list.some((n) => n.held)).toBe(false)
  })
})

describe('away', () => {
  it('an approval while locked is flagged, no banner; after unlock it shows once and still waits', () => {
    phase = 'lock'
    const id = d('ask', { app: 'agent', type: 'approval' })!
    expect(s().banners).toHaveLength(0)
    expect(s().list[0]).toMatchObject({ id, away: true })
    phase = 'desktop'
    s().arrive()
    s().arrive()
    expect(s().banners).toEqual([id])
    expect(s().list[0].resolved).toBeUndefined()
  })
})

describe('snooze', () => {
  it('a moment returns after 8000 ms as unread with a banner', () => {
    s().snooze('cal-standup', 'moment')
    expect(s().list.find((n) => n.id === 'cal-standup')?.snooze).toBe('moment')
    sched.step(7999)
    expect(s().list.find((n) => n.id === 'cal-standup')?.snooze).toBe('moment')
    sched.step(1)
    const n = s().list.find((x) => x.id === 'cal-standup')!
    expect(n.snooze).toBeUndefined()
    expect(n.read).toBe(false)
    expect(s().banners).toContain('cal-standup')
  })
  it('is refused for approvals and errors', () => {
    s().snooze('ag-folder', 'hour')
    s().snooze('sys-disk', 'hour')
    expect(s().list.filter((n) => n.snooze)).toHaveLength(0)
  })
})

describe('list actions', () => {
  it('resolve marks read and removes the banner', () => {
    s().resolve('ai-plan', 'Approved')
    expect(s().list.find((n) => n.id === 'ai-plan')).toMatchObject({ resolved: 'Approved', read: true })
    s().resolve('ai-plan', 'Discarded')
    expect(s().list.find((n) => n.id === 'ai-plan')?.resolved).toBe('Approved')
  })
  it('clearAll keeps approvals; restore brings back only what was cleared', () => {
    s().clearAll()
    expect(s().list.map((n) => n.id).sort()).toEqual(['ag-folder', 'ai-plan'])
    expect(s().kept).toBe(true)
    s().restore()
    expect(s().list).toHaveLength(14)
  })
  it('dismiss then restore; an unanswered approval cannot be dismissed', () => {
    s().dismiss('dl-invoice')
    s().dismiss('ag-folder')
    expect(s().list).toHaveLength(13)
    s().restore()
    expect(s().list).toHaveLength(14)
  })
  it('off: nothing is collected, and an app switched off collects nothing', () => {
    s().setApp('terminal', { on: false })
    expect(d('x')).toBeNull()
    s().setRule({ on: false })
    expect(s().deliver({ app: 'calendar', title: 'x', body: 'b' })).toBeNull()
  })
  it('idle returns a moment snooze and ends a session approval', () => {
    s().snooze('cal-standup', 'moment')
    d('run', { app: 'agent', type: 'approval', dest: { app: 'hub', sheet: 'run' } })
    s().idle()
    expect(s().list.find((n) => n.id === 'cal-standup')?.snooze).toBeFalsy()
    expect(s().list.find((n) => n.dest.sheet === 'run')).toMatchObject({ resolved: 'Session ended' })
    expect(s().list.find((n) => n.id === 'ag-folder')?.resolved).toBeUndefined()
  })
})

describe('destinations', () => {
  it('a Memory notification opens Memory, with no placeholder toast', () => {
    swapScheduler(createManualScheduler())
    useShell.setState({ toast: null })
    s().go('sys-index')
    expect(useShell.getState().sets[useShell.getState().current].some((w) => w.app === 'memory')).toBe(true)
    expect(useShell.getState().toast).toBeNull()
  })
  it('a software notification opens Software Center on its tab', () => {
    useShell.setState({ toast: null })
    s().go('sw-updates')
    expect(useSoftware.getState().view.tab).toBe('updates')
    expect(useShell.getState().sets[useShell.getState().current].some((w) => w.app === 'store')).toBe(true)
    expect(useShell.getState().toast).toBeNull()
  })
})

describe('storage', () => {
  it('saves after a change, reads back, and reset removes the key', () => {
    expect(mem.size).toBe(0)
    s().readAll()
    expect(mem.has('mosaic.notify.v1')).toBe(true)
    const again = createNotifyStore(sched, { getItem: (k) => mem.get(k) ?? null, setItem: () => {}, removeItem: () => {} }, () => phase, () => false)
    expect(again.getState().list.every((n) => n.read)).toBe(true)
    s().reset()
    expect(mem.size).toBe(0)
    expect(s().list).toHaveLength(14)
  })
  it('saves nothing during a visit or in a scene', () => {
    visit = true
    s().readAll()
    expect(mem.size).toBe(0)
    visit = false
    s().load('banner')
    s().readAll()
    expect(mem.size).toBe(0)
    expect(s().banners).toEqual(['ag-folder', 'term-tests'])
  })
  it('stored junk gives the samples', () => {
    mem.set('mosaic.notify.v1', '{"v":1,"list":"x"}')
    const x = createNotifyStore(sched, { getItem: (k) => mem.get(k) ?? null, setItem: () => {}, removeItem: () => {} }, () => phase, () => false)
    expect(x.getState().list).toHaveLength(14)
  })
})

describe('room notifications', () => {
  it('a room notification opens its room, and asks only while unresolved', () => {
    useRooms.getState().reset()
    useRooms.setState({ persist: false })
    const note = (resolved?: string) => d('ask', { app: 'agent', type: 'approval', dest: { app: 'room', room: 'r4', task: 't1' }, ...(resolved ? { resolved } : {}) })!
    s().go(note('Stopped'))
    expect(useRooms.getState()).toMatchObject({ view: 'room', sel: 'r4', asking: null, ses: null })
    s().go(note())
    expect(useRooms.getState().asking).toEqual({ rid: 'r4', tid: 't1' })
    useRooms.getState().decide('later')
    s().go(d('done', { app: 'agent', type: 'task', dest: { app: 'room', room: 'r1', task: 't2' } })!)
    expect(useRooms.getState()).toMatchObject({ sel: 'r1', asking: null, ses: { tid: 't2' } })
  })
})

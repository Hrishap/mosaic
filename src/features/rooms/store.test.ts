import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createManualScheduler } from '../../sim/scheduler'
import { useAgents } from '../agents/store'
import { useHistory } from '../history/store'
import { useNotify } from '../notify/store'
import { createRoomStore } from './store'

const memory = () => {
  const kept = new Map<string, string>()
  return { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k), kept }
}
vi.stubGlobal('window', globalThis) // toasts set timers on window
let visiting = false
let desktop = true
let scheduler = createManualScheduler()
const make = (storage = memory()) => ({ storage, s: createRoomStore(scheduler, storage, { visiting: () => visiting, onDesktop: () => desktop }) })
const saved = (storage: ReturnType<typeof memory>) => storage.kept.get('mosaic.rooms.v1')
const titles = () => useHistory.getState().entries.map((e) => e.title)

beforeEach(() => {
  visiting = false
  desktop = true
  scheduler = createManualScheduler()
  useNotify.setState({ list: [], banners: [] })
  // Codex ships signed out; the default draft needs it.
  useAgents.setState((a) => ({ st: { ...a.st, codex: 'ready' }, share: { ...a.share, claude: true, codex: true, gemini: true }, limits: {} }))
})

describe('room store', () => {
  it('starts a room, saves it, records it and reads it back', () => {
    const { s, storage } = make()
    s.getState().create()
    s.getState().start()
    const { view, sel, rooms } = s.getState()
    expect([view, rooms[0].id]).toEqual(['room', sel])
    expect(rooms[0].tasks.map((t) => t.st)).toEqual(['queued', 'queued', 'queued'])
    expect(titles()).toContain('Started an Agent Room')
    expect(make(storage).s.getState().rooms[0].id).toBe(sel)
    s.getState().stop()
    expect(s.getState().rooms[0].phase).toBe('stopped')
    expect(titles()).toContain('Stopped an Agent Room')
  })

  it('keeps the draft and says why when it cannot start', () => {
    useAgents.setState((a) => ({ share: { ...a.share, gemini: false } }))
    const { s } = make()
    s.getState().create()
    s.getState().start()
    expect(s.getState()).toMatchObject({ view: 'setup', draft: { step: 3, err: expect.stringContaining('Google is off') } })
  })

  it('returns to the list when the open room is removed, and reset brings the samples back', () => {
    const { s, storage } = make()
    s.getState().open('r4')
    s.getState().remove()
    expect([s.getState().view, s.getState().rooms.length]).toEqual(['list', 4])
    s.getState().reset()
    expect(s.getState().rooms).toHaveLength(5)
    expect(saved(storage)).toBeUndefined()
  })

  it('refuses a secret as a new name', () => {
    const { s } = make()
    s.getState().open('r4')
    s.getState().rename('token=abc123')
    expect(s.getState().rooms.find((r) => r.id === 'r4')!.name).toBe('Dependency tidy')
    s.getState().rename('Tidy up')
    expect(s.getState().rooms.find((r) => r.id === 'r4')!.name).toBe('Tidy up')
  })

  it('does not stop a room that has nothing left running', () => {
    const { s } = make()
    for (const id of ['r1', 'r5']) {
      s.getState().open(id)
      s.getState().stop()
      expect(s.getState().rooms.find((r) => r.id === id)!.phase).toBe('running')
    }
  })

  it('falls back to the samples for stored text it cannot trust', () => {
    const storage = memory()
    storage.setItem('mosaic.rooms.v1', '{nonsense')
    expect(make(storage).s.getState().rooms).toHaveLength(5)
  })

  it('writes nothing for a scene', () => {
    const { s, storage } = make()
    s.getState().load('roomempty')
    expect([s.getState().view, s.getState().sel]).toEqual(['room', 'r4'])
    s.getState().rename('Changed')
    expect(saved(storage)).toBeUndefined()
  })

  it('keeps a guest visit apart from the saved rooms', () => {
    const { s, storage } = make()
    s.getState().open('r4')
    s.getState().rename('Mine')
    const before = saved(storage)
    visiting = true
    s.getState().visit()
    expect(s.getState().rooms.find((r) => r.id === 'r4')!.name).toBe('Dependency tidy')
    s.getState().open('r4')
    s.getState().rename('Guest')
    s.getState().reset()
    visiting = false
    s.getState().leave()
    expect(s.getState().rooms.find((r) => r.id === 'r4')!.name).toBe('Mine')
    expect(saved(storage)).toBe(before)
  })
})

describe('a running room', () => {
  const asks = () => useNotify.getState().list.filter((n) => n.type === 'approval' && n.dest.app === 'room')
  const open = () => asks().filter((n) => !n.resolved)
  /** One Claude task, run up to its first request (npm test). */
  const running = (agents = 1, storage = memory()) => {
    const { s } = make(storage)
    s.getState().create()
    s.getState().edit((d) => ({ ...d, agents: d.agents.slice(0, agents) }))
    s.getState().start()
    scheduler.step(60_000)
    const rid = s.getState().sel!
    const t = (tid = 't1') => s.getState().rooms.find((r) => r.id === rid)!.tasks.find((q) => q.id === tid)!
    return { s, rid, t, storage }
  }

  it('steps on the timer and stops at the first request', () => {
    const { s, t } = running()
    expect([t().st, t().i]).toEqual(['waiting', 3])
    expect(open()).toHaveLength(1)
    s.getState().decide('once') // nothing asked: ignored
    expect(t().st).toBe('waiting')
  })

  it('ignores an answer for a task that is not waiting and resolves the notification', () => {
    const { s, rid, t } = running()
    s.getState().ask(rid, 't1')
    useNotify.setState((n) => ({ list: n.list.map((x) => ({ ...x, resolved: undefined })) }))
    s.setState((st) => ({ rooms: st.rooms.map((r) => (r.id === rid ? { ...r, tasks: r.tasks.map((q) => ({ ...q, st: 'paused' as const })) } : r)) }))
    s.getState().decide('once')
    expect([t().st, t().i, s.getState().asking, open().length]).toEqual(['paused', 3, null, 0])
  })

  it('forgets the closed sheet when its task is acted on, so it cannot reopen by itself', () => {
    const { s, rid, t } = running()
    s.getState().ask(rid, 't1')
    s.getState().act('pause', 't1')
    expect(s.getState().asking).toBeNull()
    s.getState().act('resume', 't1')
    scheduler.step(60_000)
    expect([t().st, s.getState().asking]).toEqual(['waiting', null])
  })

  it('keeps "allow in this room" to the one task', () => {
    const { s, rid, t } = running(3)
    s.getState().ask(rid, 't1')
    s.getState().decide('room')
    expect([t().i, t().grants]).toEqual([4, { run: true }])
    expect(t('t2').grants).toEqual({})
    expect(titles()[0]).toContain('Allowed in this room')
  })

  it('stops the waiting task and closes the sheet when sharing is turned off', () => {
    const { s, rid, t } = running()
    s.getState().ask(rid, 't1')
    useAgents.setState((a) => ({ share: { ...a.share, claude: false } }))
    expect([t().st, t().last]).toEqual(['stopped', 'Sending content to Anthropic is off'])
    expect([s.getState().asking, open().length]).toEqual([null, 0])
  })

  it('leaves one timer after pause and resume', () => {
    const { s } = make()
    s.getState().create()
    s.getState().edit((d) => ({ ...d, agents: d.agents.slice(0, 1) }))
    s.getState().start()
    scheduler.step(700)
    s.getState().act('pause', 't1')
    s.getState().act('resume', 't1')
    scheduler.step(2300 + 350)
    expect(s.getState().rooms[0].tasks[0].i).toBe(1)
  })

  it('cancels every timer on idle and on a visit', () => {
    for (const leave of ['idle', 'visit'] as const) {
      const { s } = make()
      s.getState().create()
      s.getState().start()
      scheduler.step(700)
      s.getState()[leave]()
      const before = s.getState().rooms
      scheduler.step(60_000)
      expect(s.getState().rooms).toBe(before)
    }
  })

  it('ignores answers when not on the desktop', () => {
    const { s, rid, t } = running()
    s.getState().ask(rid, 't1')
    desktop = false
    s.getState().decide('once')
    expect([t().st, open().length]).toEqual(['waiting', 1])
  })

  it('stops the unfinished tasks of a live room on reload, not those of a sample that never ran', () => {
    const { storage, rid } = running()
    const again = make(storage).s.getState()
    expect(again.rooms.find((r) => r.id === rid)!.tasks[0]).toMatchObject({ st: 'stopped', last: 'Stopped when the desktop session ended' })
    expect(again.rooms.find((r) => r.id === 'r3')!.tasks[0].st).toBe('working')
  })

  it('writes and times nothing for a scene', () => {
    const { s, storage } = make()
    s.getState().load('roomempty')
    const before = s.getState().rooms
    scheduler.step(60_000)
    expect(s.getState().rooms).toBe(before)
    expect(saved(storage)).toBeUndefined()
  })
})

describe('live room scenes', () => {
  it.each([['room', 'overview'], ['roomdesk', 'overview'], ['roomtracks', 'tracks'], ['roomtasks', 'tasks'], ['roomcopies', 'copies'], ['approval', 'overview']])('%s opens its view, not live, and writes nothing', (scene, tab) => {
    const { s, storage } = make()
    s.getState().load(scene)
    const { rooms, sel, tab: at, asking } = s.getState()
    const r = rooms.find((x) => x.id === sel)!
    expect([at, r.id, r.live, asking]).toEqual([tab, scene === 'roomcopies' ? 'r1' : 'r6', undefined, scene === 'approval' ? { rid: 'r6', tid: 't1' } : null])
    if (scene === 'approval' || scene === 'room' || scene === 'roomdesk') expect(r.tasks.some((t) => t.st === 'waiting')).toBe(true)
    scheduler.step(60_000)
    expect(s.getState().rooms).toBe(rooms)
    expect(saved(storage)).toBeUndefined()
  })
})

describe('review and merge', () => {
  const ready = (scene = 'roommerge') => { const m = make(); m.s.getState().load(scene); m.s.setState({ persist: true }); return m }
  const r1 = (s: ReturnType<typeof make>['s']) => s.getState().rooms.find((r) => r.id === 'r1')!
  const notes = () => useNotify.getState().list.map((n) => n.title)
  beforeEach(() => useHistory.setState({ entries: [] }))

  it('merge: preview, tick, Confirm shows merging, then done after 2200 ms; before that nothing is merged', () => {
    const { s } = ready()
    s.getState().review('confirmBox')
    s.getState().review('merge')
    expect(r1(s).merge.stage).toBe('merging')
    scheduler.step(2199)
    expect(r1(s).phase).not.toBe('merged')
    scheduler.step(1)
    expect([r1(s).phase, r1(s).merge.stage]).toEqual(['merged', 'done'])
  })

  it('merge needs an explicit Confirm: stepping time with the box ticked but no Confirm never merges', () => {
    const { s } = ready()
    s.getState().review('confirmBox')
    scheduler.step(60_000)
    expect([r1(s).phase, r1(s).merge.stage]).not.toEqual(['merged', 'done'])
    expect(s.getState().review('merge', false)).toBe(true)
    const fresh = ready().s
    expect(fresh.getState().review('merge')).toBe(false)
    expect(fresh.getState().err).not.toBe('')
  })

  it('a failed merge keeps decisions, records History and notifies; retry after ticking again succeeds', () => {
    const { s } = ready()
    const decisions = r1(s).review
    s.getState().review('confirmBox')
    s.getState().review('merge', true)
    scheduler.step(2200)
    expect([r1(s).merge.stage, r1(s).review]).toEqual(['failed', decisions])
    expect(titles()).toContain('Merge failed')
    expect(notes()).toContain('Merge failed')
    expect(s.getState().review('merge')).toBe(false) // the box was cleared
    s.getState().review('preview')
    s.getState().review('confirmBox')
    s.getState().review('merge')
    scheduler.step(2200)
    expect(r1(s).phase).toBe('merged')
  })

  it('reload during merging leaves the preview and no timer', () => {
    const { s } = ready()
    s.getState().review('confirmBox')
    s.getState().review('merge')
    s.getState().load(null)
    scheduler.step(60_000)
    expect([r1(s).phase, r1(s).merge.stage, r1(s).merge.ok]).toEqual(['running', 'preview', false])
  })

  it('idle, visit and leave cancel a pending merge timer', () => {
    for (const stop of ['idle', 'visit', 'leave'] as const) {
      const { s } = ready()
      s.getState().review('confirmBox')
      s.getState().review('merge')
      if (stop === 'leave') s.getState().visit()
      expect(s.getState().review('merge')).toBe(false) // already merging: no second timer
      s.getState()[stop]()
      scheduler.step(60_000)
      expect(s.getState().rooms.some((r) => r.phase === 'merged' && r.id === 'r1')).toBe(false)
      expect(s.getState().rooms.some((r) => r.merge.stage === 'merging')).toBe(false)
    }
  })

  it('a merge writes History once and notifies \'Merge completed\'; Undo merge records History and says it is simulated', () => {
    const { s } = ready()
    s.getState().review('confirmBox')
    s.getState().review('merge')
    scheduler.step(2200)
    expect(titles().filter((t) => t.startsWith('Merged '))).toHaveLength(1)
    expect(notes()).toContain('Merge completed')
    expect(s.getState().review('undoMerge')).toBe(true)
    expect(r1(s).phase).not.toBe('merged')
    expect(useHistory.getState().entries.find((e) => e.title.startsWith('Merge undone'))?.why).toContain('Simulated')
  })

  it('a refused manual edit stores nothing, logs nothing, notifies nothing', () => {
    const { s } = ready('roomconflict')
    const before = r1(s)
    expect(s.getState().review('saveManual', 'src/api/pulse.ts', 'const key = "sk-live-abcdefghijklmnop1234567890"')).toBe(false)
    expect([r1(s), titles(), notes()]).toEqual([before, [], []])
    expect(s.getState().err).not.toBe('')
  })

  it.each([['review', 'review', 'src/api/cache.ts', 'r1'], ['roomconflict', 'review', 'src/api/pulse.ts', 'r1'], ['roomtests', 'tests', null, 'r1'], ['roommerge', 'merge', null, 'r1'], ['roomsummary', 'merge', null, 'r2']])('%s opens its tab and file, writes nothing and starts no timer', (scene, tab, file, rid) => {
    const { s, storage } = make()
    s.getState().load(scene)
    const { rooms, sel, tab: at, file: f } = s.getState()
    expect([at, f, sel]).toEqual([tab, file, rid])
    if (scene === 'roommerge') expect(rooms.find((r) => r.id === 'r1')!.merge.stage).toBe('preview')
    if (scene === 'roomsummary') expect(rooms.find((r) => r.id === 'r2')!.phase).toBe('merged')
    scheduler.step(60_000)
    expect(s.getState().rooms).toBe(rooms)
    expect(saved(storage)).toBeUndefined()
  })

  it('review actions are refused on a closed room', () => {
    const { s } = ready('roomsummary')
    s.getState().review('closeRoom')
    const closed = s.getState().rooms.find((r) => r.id === 'r2')!
    s.getState().open('r2')
    expect(s.getState().review('verdict', 'src/api/cache.ts', 'rejected')).toBe(false)
    expect(s.getState().review('acceptRest')).toBe(false)
    expect(s.getState().rooms.find((r) => r.id === 'r2')).toBe(closed)
  })
})

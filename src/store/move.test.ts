import { beforeEach, describe, expect, it } from 'vitest'
import { useHistory } from '../features/history/store'
import { dropRects } from '../shell/dropRects'
import { linkFront, MAX_FRAME, moveToSpace } from '../shell/engine'
import { initialSets, type SpaceId } from '../shell/fixtures'
import { initialShell } from '../shell/scenes'
import type { AppId } from '../shell/types'
import { createManualScheduler, type Scheduler } from '../sim/scheduler'
import { swapScheduler, useShell } from './shell'
import { undoEntry } from './undo'

const initialHistory = useHistory.getState()
let sched: Scheduler
const st = () => useShell.getState()
const win = (space: SpaceId, app: AppId) => st().sets[space].find((w) => w.app === app)
const uids = () => Object.values(st().sets).flat().map((w) => w.uid)
const unique = () => expect(new Set(uids()).size).toBe(uids().length)

beforeEach(() => {
  swapScheduler((sched = createManualScheduler()))
  useHistory.setState(initialHistory, true)
  st().applyScene(initialShell())
})

describe('moveToSpace', () => {
  it('moves the window to the top of the other workspace, keeping its uid', () => {
    const sets = initialSets()
    const before = sets.dev.find((w) => w.app === 'term')!
    const next = moveToSpace(sets, 'term', 'dev', 'study')!
    expect(next.dev.some((w) => w.app === 'term')).toBe(false)
    expect(next.study.at(-1)).toMatchObject({ app: 'term', min: false, max: false, group: null })
    expect(next.study.at(-1)!.uid).toBe(before.uid)
    expect(next.study.at(-1)!.z).toBeGreaterThan(Math.max(...sets.study.map((w) => w.z)))
    expect(next.reel).toBe(sets.reel)
  })

  it('clears min and max', () => {
    const sets = initialSets()
    sets.dev = sets.dev.map((w) => ({ ...w, min: true, max: true }))
    expect(moveToSpace(sets, 'term', 'dev', 'study')!.study.at(-1)).toMatchObject({ min: false, max: false })
  })

  it('refuses a duplicate, the same workspace and a missing app', () => {
    expect(moveToSpace(initialSets(), 'web', 'dev', 'study')).toBeNull()
    expect(moveToSpace(initialSets(), 'term', 'dev', 'dev')).toBeNull()
    expect(moveToSpace(initialSets(), 'pdf', 'dev', 'study')).toBeNull()
  })

  it('dissolves a group left with one member', () => {
    const sets = initialSets()
    sets.dev = linkFront(sets.dev)
    const linked = sets.dev.find((w) => w.group)!.app
    const next = moveToSpace(sets, linked, 'dev', 'reel')!
    expect([...next.dev, ...next.reel].every((w) => w.group === null)).toBe(true)
  })
})

describe('moveWindow', () => {
  it('moves, toasts in mint and clears the arrange undo', () => {
    st().applyPreset('build')
    st().moveWindow('term', 'study')
    expect(win('dev', 'term')).toBeUndefined()
    expect(win('study', 'term')).toBeDefined()
    expect(st().current).toBe('dev')
    expect(st().undo).toBeNull()
    expect(st().toast).toMatchObject({ title: 'Moved Terminal to Thesis', body: 'It is waiting there. Switch workspaces with the tabs at the bottom.', tone: 'mint' })
  })

  it('refuses a second window of an app in amber and changes nothing', () => {
    st().applyPreset('build')
    const { sets, undo } = st()
    st().moveWindow('web', 'study')
    expect(st().sets).toBe(sets)
    expect(st().undo).toBe(undo)
    expect(st().toast).toMatchObject({ title: 'Browser is already open in Thesis', body: 'A workspace keeps one window per app. Close the other one first.', tone: 'amb' })
  })

  it('lands a pending restore first', () => {
    st().restore('dev', 2) // web and notes, staggered
    st().moveWindow('web', 'reel')
    sched.step(500)
    expect(st().sets.dev.map((w) => w.app)).toEqual(['notes'])
    unique()
  })
})

describe('undoing a move', () => {
  const undo = () => st().toast!.action!.run()

  it('puts both workspaces back, with the link group, the arrange undo and the same uid, without a History entry', () => {
    st().linkFront()
    const { sets, undo: arrange } = st()
    const app = sets.dev.find((w) => w.group)!.app
    const entries = useHistory.getState().entries
    st().moveWindow(app, 'reel')
    expect(st().toast!.action!.label).toBe('Undo')
    undo()
    expect(st().sets.dev).toEqual(sets.dev)
    expect(st().sets.reel).toEqual(sets.reel)
    expect(st().undo).toEqual(arrange)
    expect(arrange).not.toBeNull()
    expect(useHistory.getState().entries).toBe(entries)
    expect(st().toast).toMatchObject({ title: 'Move undone', tone: 'mint' })
    expect(st().toast!.action).toBeUndefined()
  })

  it('works after switching workspace, which still drops the arrange undo', () => {
    st().applyPreset('build')
    const { dev, study } = st().sets
    st().moveWindow('term', 'study')
    st().setSpace('study')
    undo()
    expect(st().sets.dev).toEqual(dev)
    expect(st().sets.study).toEqual(study)
    expect(st().current).toBe('study')
    expect(st().undo).toBeNull()
  })

  it('still works after focusing another window in the workspace it left', () => {
    const { dev, study } = st().sets
    st().moveWindow('term', 'study')
    st().focus('web')
    expect(win('dev', 'web')!.z).toBeGreaterThan(dev.find((w) => w.app === 'web')!.z)
    undo()
    expect(st().toast!.title).toBe('Move undone')
    expect(st().sets.dev).toEqual(dev)
    expect(st().sets.study).toEqual(study)
  })

  it('still works after a click on a window tab, even one still held down', () => {
    const { dev } = st().sets
    st().moveWindow('term', 'study')
    st().startDrag('code', 'move', { x: 0, y: 0, rl: 0, rt: 0 }, 1)
    undo()
    expect(st().toast!.title).toBe('Move undone')
    expect(st().drag).toBeNull()
    expect(st().sets.dev).toEqual(dev)
  })

  it.each<[string, () => void]>([
    ['a nudged window in the workspace it left', () => st().nudge('code', 10, 0)],
    ['the workspace it left', () => st().close('code')],
    ['the workspace it went to', () => st().close('pdf', 'study')],
    ['a restore still placing windows', () => st().restore('dev', 1)],
  ])('refuses with a reason after a change in %s', (_, change) => {
    st().moveWindow('term', 'study')
    const { run } = st().toast!.action!
    change()
    sched.step(500)
    const { sets } = st()
    run()
    expect(st().sets).toEqual(sets)
    expect(st().toast).toMatchObject({ title: 'Not undone', body: 'DevPulse or Thesis has changed since the move.', tone: 'neutral' })
  })

  it('a second run changes nothing', () => {
    st().moveWindow('term', 'study')
    const { run } = st().toast!.action!
    run()
    const { sets } = st()
    run()
    expect(st().sets).toBe(sets)
    expect(st().toast!.title).toBe('Not undone')
  })

  it('a refused move offers no Undo', () => {
    st().moveWindow('web', 'study')
    expect(st().toast!.action).toBeUndefined()
  })
})

// Stage = desktop + 68 px of Spine; the stage sits at the origin here.
const over = (index: number, scale = 1) => {
  const r = dropRects('dev', 'code')[index]
  return { x: (r.x + r.w / 2 + 68) * scale, y: (r.y + r.h / 2) * scale }
}
const grab = (app: AppId, scale = 1) => st().startDrag(app, 'move', { x: 300, y: 100, rl: 0, rt: 0 }, scale)

describe('drop targets', () => {
  it('offers one 236x64 target per other workspace and one for MOSAIC AI, centred as one row', () => {
    expect(dropRects('dev', 'code').map((r) => [r.id, r.w, r.h])).toEqual([['study', 236, 64], ['reel', 236, 64], ['ai', 236, 64]])
    const [a, b, c] = dropRects('dev', 'code')
    expect([b.x - a.x, c.x - b.x, new Set([a.y, b.y, c.y]).size]).toEqual([248, 248, 1])
    expect(a.x).toBe(MAX_FRAME.w - c.x - c.w)
  })

  it('releasing over one moves the window with its original frame and no snap', () => {
    const before = win('dev', 'term')!
    grab('term', 1.25)
    st().moveDrag(over(0, 1.25))
    expect(st().drag!.over).toBe('study')
    expect(st().ghost).toBeNull()
    st().endDrag()
    expect(st().drag).toBeNull()
    expect(win('dev', 'term')).toBeUndefined()
    expect(win('study', 'term')).toMatchObject({ x: before.x, y: before.y, w: before.w, h: before.h, uid: before.uid })
  })

  it('cancelDrag over a target moves nothing', () => {
    const before = win('dev', 'term')!
    grab('term')
    st().moveDrag(over(0))
    st().cancelDrag()
    expect(win('dev', 'term')).toMatchObject({ x: before.x, y: before.y })
    expect(st().sets.study).toHaveLength(3)
    expect(st().toast).toBeNull()
  })

  it('a refused drop leaves the window where it started', () => {
    const before = win('dev', 'web')!
    grab('web')
    st().moveDrag(over(0))
    st().endDrag()
    expect(win('dev', 'web')).toMatchObject({ x: before.x, y: before.y })
    expect(st().toast!.tone).toBe('amb')
  })

  it('a click or a twitch over a target moves nothing', () => {
    const p = over(0)
    st().startDrag('term', 'move', { ...p, rl: 0, rt: 0 }, 1)
    st().moveDrag({ x: p.x + 5, y: p.y })
    expect(st().drag).toMatchObject({ go: false, over: null })
    st().endDrag()
    expect(win('dev', 'term')).toBeDefined()
  })

  it('linked windows and resizes have no target', () => {
    st().linkFront()
    grab(st().sets.dev.find((w) => w.group)!.app)
    st().moveDrag(over(0))
    expect(st().drag!.over).toBeNull()
    st().cancelDrag()
    st().startDrag('web', 'se', { x: 300, y: 100, rl: 0, rt: 0 }, 1)
    st().moveDrag(over(0))
    expect(st().drag!.over).toBeNull()
  })
})

describe('open', () => {
  it('keeps the arrange undo for an app already in the workspace', () => {
    st().applyPreset('build')
    const { undo } = st()
    st().open('code')
    expect(st().undo).toBe(undo)
    st().open('pdf')
    expect(st().undo).toBeNull()
  })
})

describe('uids when a layout is applied', () => {
  const termUid = () => win('dev', 'term')!.uid

  it('a scene applied over a running shell keeps every mounted window', () => {
    const before = uids()
    st().applyScene(initialShell())
    expect(uids()).toEqual(before)
  })

  it('keeps the uid of an app already in the workspace', () => {
    const uid = termUid()
    st().restore('dev', 1) // a fixture snapshot with its own uids
    sched.step(500)
    expect(termUid()).toBe(uid)
  })

  it.each<[string, () => () => void]>([
    ['restore', () => { st().saveSnapshot('dev'); return () => { st().restore('dev', 3); sched.step(500) } }],
    ['load', () => { st().saveLayout(); return () => st().loadLayout() }],
    ['setLayout', () => { const w = st().sets.dev; return () => st().setLayout('dev', w) }],
    ['history undo', () => { st().restore('dev', 0); sched.step(500); const id = useHistory.getState().entries[0].id; return () => { undoEntry(id) } }],
    ['arrange undo', () => { const w = st().sets.dev; return () => { useShell.setState({ undo: { space: 'dev', wins: w } }); st().undoLayout() } }],
  ])('%s gives a moved window a fresh uid', (_, prepare) => {
    const uid = termUid()
    const apply = prepare()
    st().moveWindow('term', 'study')
    apply()
    expect(win('study', 'term')!.uid).toBe(uid)
    expect(termUid()).not.toBe(uid)
    unique()
  })
})

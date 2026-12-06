import { describe, expect, it } from 'vitest'
import { createManualScheduler } from '../sim/scheduler'
import { initialShell } from '../shell/scenes'
import { usePreferences } from './preferences'
import { createShellStore } from './shell'

const mk = () => {
  const sch = createManualScheduler()
  return { sch, st: createShellStore(sch, initialShell()) }
}
type Store = ReturnType<typeof mk>['st']
const win = (st: Store, app: string) => st.getState().sets.dev.find((w) => w.app === app)

describe('shell store', () => {
  it('openSettings sets the section and keeps one window; no section keeps the last one', () => {
    const { st } = mk()
    expect(st.getState().settings).toBe('appearance')
    st.getState().openSettings('ai')
    st.getState().openSettings('ai')
    st.getState().openSettings()
    expect(st.getState().settings).toBe('ai')
    expect(st.getState().sets.dev.filter((w) => w.app === 'settings')).toHaveLength(1)
  })

  it('close removes; minimize then open restores', () => {
    const { st } = mk()
    st.getState().close('web')
    expect(win(st, 'web')).toBeUndefined()
    st.getState().minimize('code')
    expect(win(st, 'code')?.min).toBe(true)
    st.getState().open('code')
    expect(win(st, 'code')?.min).toBe(false)
  })

  it('drag moves; endDrag without ghost keeps the moved frame', () => {
    const { st } = mk()
    st.getState().startDrag('code', 'move', { x: 500, y: 500, rl: 0, rt: 0 }, 1)
    st.getState().moveDrag({ x: 540, y: 520 })
    expect(win(st, 'code')).toMatchObject({ x: 76, y: 132 })
    expect(st.getState().ghost).toBeNull()
    st.getState().endDrag()
    expect(win(st, 'code')).toMatchObject({ x: 76, y: 132 })
    expect(st.getState().drag).toBeNull()
  })

  it('endDrag with a ghost applies the snap', () => {
    const { st } = mk()
    st.getState().startDrag('code', 'move', { x: 500, y: 500, rl: 0, rt: 0 }, 1)
    st.getState().moveDrag({ x: 10, y: 400 }) // px = 10 - 68 < 18
    expect(st.getState().ghost).toEqual({ x: 16, y: 16, w: 808, h: 868 })
    st.getState().endDrag()
    expect(win(st, 'code')).toMatchObject({ x: 16, y: 16, w: 808, h: 868 })
    expect(st.getState().ghost).toBeNull()
  })

  it('with edge snapping off a drag to the left edge shows no ghost and keeps the dragged frame', () => {
    const { st } = mk()
    usePreferences.getState().set({ snap: 'off' })
    try {
      st.getState().startDrag('code', 'move', { x: 500, y: 500, rl: 0, rt: 0 }, 1)
      st.getState().moveDrag({ x: 10, y: 400 })
      expect(st.getState().ghost).toBeNull()
      const dragged = { ...win(st, 'code')! }
      st.getState().endDrag()
      expect(win(st, 'code')).toEqual(dragged)
    } finally {
      usePreferences.getState().set({ snap: 'on' })
    }
  })

  it('cancelDrag restores original frames, clears ghost, stays in the workspace', () => {
    const { st } = mk()
    const before = { ...win(st, 'code')! }
    st.getState().startDrag('code', 'move', { x: 500, y: 500, rl: 0, rt: 0 }, 1)
    st.getState().moveDrag({ x: 10, y: 400 })
    st.getState().cancelDrag()
    expect(win(st, 'code')).toMatchObject({ x: before.x, y: before.y, w: before.w, h: before.h })
    expect(st.getState().ghost).toBeNull()
    expect(st.getState().drag).toBeNull()
    expect(st.getState().current).toBe('dev')
    expect(st.getState().sets.study).toHaveLength(3)
  })

  it('linked windows move together and are all restored on cancel', () => {
    const { st } = mk()
    const base = initialShell()
    st.getState().applyScene({
      ...base,
      sets: { ...base.sets, dev: base.sets.dev.map((w) => (w.app === 'code' || w.app === 'web' ? { ...w, group: 'g' } : w)) },
    })
    const o = { code: win(st, 'code')!.x, web: win(st, 'web')!.x }
    st.getState().startDrag('code', 'move', { x: 0, y: 500, rl: 0, rt: 0 }, 1)
    st.getState().moveDrag({ x: 100, y: 500 })
    expect(win(st, 'web')!.x).toBe(o.web + 100)
    expect(st.getState().ghost).toBeNull()
    st.getState().cancelDrag()
    expect(win(st, 'web')!.x).toBe(o.web)
    expect(win(st, 'code')!.x).toBe(o.code)
  })

  it('resize uses the scale passed at start', () => {
    const { st } = mk()
    const w0 = win(st, 'term')!.w
    st.getState().startDrag('term', 'e', { x: 0, y: 0, rl: 0, rt: 0 }, 2)
    st.getState().moveDrag({ x: 100, y: 0 })
    expect(win(st, 'term')!.w).toBe(w0 + 50)
  })

  it('say auto-dismisses after 7000 ms; a newer toast is not cut short', () => {
    const { st, sch } = mk()
    st.getState().say('A', 'a', 'mint')
    sch.step(4000)
    st.getState().say('B', 'b', 'mint')
    sch.step(4000)
    expect(st.getState().toast?.title).toBe('B')
    sch.step(3000)
    expect(st.getState().toast).toBeNull()
  })

  it('second startDrag is ignored; cancel after several moves restores ORIGINALS', () => {
    const { st } = mk()
    const x0 = win(st, 'code')!.x
    st.getState().startDrag('code', 'move', { x: 0, y: 500, rl: 0, rt: 0 }, 1)
    st.getState().moveDrag({ x: 50, y: 500 })
    st.getState().startDrag('code', 'move', { x: 50, y: 500, rl: 0, rt: 0 }, 1)
    st.getState().moveDrag({ x: 90, y: 500 })
    st.getState().cancelDrag()
    expect(win(st, 'code')!.x).toBe(x0)
  })

  it('moveDrag with no drag is a no-op', () => {
    const { st } = mk()
    const before = st.getState().sets
    st.getState().moveDrag({ x: 9, y: 9 })
    expect(st.getState().sets).toBe(before)
  })

  it('closing the dragged window leaves no stuck drag', () => {
    const { st } = mk()
    st.getState().startDrag('code', 'move', { x: 500, y: 500, rl: 0, rt: 0 }, 1)
    st.getState().moveDrag({ x: 10, y: 400 })
    st.getState().close('code')
    expect(win(st, 'code')).toBeUndefined()
    expect(st.getState().drag).toBeNull()
    expect(st.getState().ghost).toBeNull()
  })

  it('nudge moves by dx/dy with engine clamps, moves linked windows, ignores maximized windows', () => {
    const { st } = mk()
    const { x, y } = win(st, 'code')!
    st.getState().nudge('code', 16, -16)
    expect(win(st, 'code')).toMatchObject({ x: x + 16, y: y - 16 })
    st.getState().nudge('code', 0, -9999)
    expect(win(st, 'code')!.y).toBe(0)
    st.getState().toggleMax('term')
    const t = { ...win(st, 'term')! }
    st.getState().nudge('term', 16, 16)
    expect(win(st, 'term')).toMatchObject({ x: t.x, y: t.y })
    const base = initialShell()
    st.getState().applyScene({
      ...base,
      sets: { ...base.sets, dev: base.sets.dev.map((w) => (w.app === 'code' || w.app === 'web' ? { ...w, group: 'g' } : w)) },
    })
    const web = win(st, 'web')!.x
    st.getState().nudge('code', 16, 0)
    expect(win(st, 'web')!.x).toBe(web + 16)
    expect(win(st, 'term')!.x).toBe(base.sets.dev.find((w) => w.app === 'term')!.x)
  })

  it('nudgeSize resizes by dw/dh, never below 340x220, and un-maximizes', () => {
    const { st } = mk()
    const { w, h } = win(st, 'code')!
    st.getState().nudgeSize('code', 16, 16)
    expect(win(st, 'code')).toMatchObject({ w: w + 16, h: h + 16 })
    st.getState().nudgeSize('code', -9999, -9999)
    expect(win(st, 'code')).toMatchObject({ w: 340, h: 220 })
    st.getState().toggleMax('code')
    st.getState().nudgeSize('code', 16, 0)
    expect(win(st, 'code')!.max).toBe(false)
  })

  it('nudge and nudgeSize do nothing during a drag', () => {
    const { st } = mk()
    st.getState().startDrag('code', 'move', { x: 0, y: 0, rl: 0, rt: 0 }, 1)
    const before = st.getState().sets
    st.getState().nudge('code', 16, 16)
    st.getState().nudgeSize('code', 16, 16)
    expect(st.getState().sets).toBe(before)
  })

  it('cancel after resizing a maximized window restores max', () => {
    const { st } = mk()
    st.getState().toggleMax('term')
    st.getState().startDrag('term', 'se', { x: 0, y: 0, rl: 0, rt: 0 }, 1)
    st.getState().moveDrag({ x: 50, y: 50 })
    expect(win(st, 'term')!.max).toBe(false)
    st.getState().cancelDrag()
    expect(win(st, 'term')!.max).toBe(true)
  })
})

describe('arrange and restore', () => {
  it('Build gives the engine frames, toasts what was minimized, and undo returns the previous layout', () => {
    const { st } = mk()
    st.getState().open('notes')
    const before = st.getState().sets.dev
    st.getState().applyPreset('build')
    expect(win(st, 'code')).toMatchObject({ x: 16, y: 16, w: 808, h: 868 })
    expect(win(st, 'web')).toMatchObject({ x: 840, y: 16, w: 516, h: 488 })
    expect(win(st, 'term')).toMatchObject({ x: 840, y: 520, w: 516, h: 364 })
    expect(win(st, 'notes')?.min).toBe(true)
    const t = st.getState().toast!
    expect(t.title).toBe('Build layout applied')
    expect(t.body).toContain('Notes was minimized')
    st.getState().undoLayout()
    expect(st.getState().sets.dev).toEqual(before)
    expect(st.getState().undo).toBeNull()
  })

  it('linkFront toggles a group, needs two visible windows, and can be undone', () => {
    const { st } = mk()
    st.getState().linkFront()
    expect(st.getState().sets.dev.filter((w) => w.group).map((w) => w.app).sort()).toEqual(['code', 'term'])
    st.getState().undoLayout()
    expect(st.getState().sets.dev.every((w) => w.group === null)).toBe(true)
    for (const a of ['web', 'term', 'notes']) st.getState().close(a as 'web')
    const keep = st.getState().sets.dev
    st.getState().linkFront()
    expect(st.getState().sets.dev).toBe(keep)
  })

  it('save layout and load it back; load with nothing saved does nothing', () => {
    const { st } = mk()
    const keep = st.getState().sets.dev
    st.getState().loadLayout()
    expect(st.getState().sets.dev).toBe(keep)
    st.getState().saveLayout()
    st.getState().applyPreset('focus')
    st.getState().loadLayout()
    expect(st.getState().sets.dev).toEqual(keep)
  })

  it('restore staggers windows by 55 ms, lands exactly on the snapshot and toasts missing items', () => {
    const { st, sch } = mk()
    st.getState().restore('dev', 1) // Before refactor: notes, term, code; 1 missing
    expect(win(st, 'notes')).toMatchObject({ x: 868, y: 36 })
    expect(win(st, 'code')).toMatchObject({ x: 36 }) // not yet placed (old frame)
    expect(st.getState().toast?.title).toBe('Restored with 1 missing: Before refactor')
    expect(st.getState().toast?.body).toBe('Not available: Branch preview server.')
    sch.step(54)
    expect(win(st, 'term')).toMatchObject({ x: 818 })
    sch.step(1)
    expect(win(st, 'term')).toMatchObject({ x: 560, y: 500 })
    expect(win(st, 'code')).toMatchObject({ x: 36 })
    sch.step(55)
    expect(win(st, 'code')).toMatchObject({ x: 24, y: 36 })
    expect(win(st, 'web')).toBeUndefined()
    expect(st.getState().sets.dev.map((w) => w.app)).toEqual(['notes', 'term', 'code'])
  })

  it('a newer action finishes a pending restore first; no stale timer applies later', () => {
    const { st, sch } = mk()
    st.getState().restore('dev', 1)
    st.getState().applyPreset('review')
    expect(win(st, 'web')).toMatchObject({ x: 16, y: 16, w: 872 })
    const after = st.getState().sets.dev
    sch.step(500)
    expect(st.getState().sets.dev).toEqual(after)
    st.getState().undoLayout() // returns the fully restored layout, not a half one
    expect(st.getState().sets.dev.map((w) => w.app)).toEqual(['notes', 'term', 'code'])
    expect(win(st, 'code')).toMatchObject({ x: 24, y: 36 })
  })

  it('switching space completes the restore; a restore into another space switches to it', () => {
    const { st, sch } = mk()
    st.getState().restore('dev', 2)
    st.getState().setSpace('study')
    expect(st.getState().sets.dev.map((w) => w.app)).toEqual(['notes', 'web'])
    sch.step(500)
    st.getState().restore('reel', 0)
    expect(st.getState().current).toBe('reel')
    expect(st.getState().toast?.body).toBe('Not available: USB drive “ASSETS”, Video editor project cache.')
  })
})

describe('linking keeps groups whole', () => {
  const groups = (st: Store) => st.getState().sets.dev.filter((w) => w.group).map((w) => w.app).sort()

  it('unlink clears the front window group even when the partner is minimized', () => {
    const { st } = mk()
    st.getState().linkFront() // code + term
    st.getState().minimize('term')
    st.getState().linkFront()
    expect(groups(st)).toEqual([])
    expect(st.getState().toast?.title).toBe('Windows unlinked')
  })

  it('closing a partner leaves no one-window group', () => {
    const { st } = mk()
    st.getState().linkFront()
    st.getState().close('term')
    expect(groups(st)).toEqual([])
  })

  it('linking dissolves the old group of the other window', () => {
    const { st } = mk()
    st.getState().linkFront() // code + term
    st.getState().focus('term')
    st.getState().minimize('code')
    st.getState().focus('web') // front: web (free), then term (linked to the minimized code)
    st.getState().linkFront()
    expect(groups(st)).toEqual(['term', 'web'])
    expect(win(st, 'web')!.group).toBe(win(st, 'term')!.group)
    expect(st.getState().toast?.title).toBe('Windows linked')
  })

  it('unlink never links another pair, and says unlinked while another group remains', () => {
    const { st } = mk()
    const base = initialShell()
    st.getState().open('notes')
    const g: Record<string, string> = { code: 'a', web: 'a', term: 'b', notes: 'b' }
    st.getState().applyScene({ ...base, sets: { ...base.sets, dev: st.getState().sets.dev.map((w) => ({ ...w, group: g[w.app] })) } })
    st.getState().focus('code')
    st.getState().focus('term') // two front windows belong to different groups
    st.getState().linkFront()
    expect(groups(st)).toEqual(['code', 'web'])
    expect(st.getState().toast?.title).toBe('Windows unlinked')
  })
})

describe('actions during a pending restore', () => {
  // restore('dev', 1) ends as notes, term, code
  const during = (act: (st: Store) => void) => {
    const { st, sch } = mk()
    st.getState().restore('dev', 1)
    act(st)
    const after = st.getState().sets.dev
    sch.step(500)
    expect(st.getState().sets.dev).toEqual(after)
    return st
  }

  it('preset works from the whole snapshot', () => {
    const st = during((s) => s.getState().applyPreset('review'))
    expect(win(st, 'term')).toMatchObject({ x: 560, y: 500, min: true })
  })

  it('linkFront works from the whole snapshot', () => {
    const st = during((s) => s.getState().linkFront())
    expect(win(st, 'code')).toMatchObject({ x: 24, y: 36 })
    expect(win(st, 'term')).toMatchObject({ x: 560, y: 500 })
  })

  it('saveLayout saves the whole snapshot', () => {
    const st = during((s) => s.getState().saveLayout())
    expect(st.getState().saved!.wins).toEqual(st.getState().sets.dev)
    expect(st.getState().saved!.wins.find((w) => w.app === 'term')).toMatchObject({ x: 560, y: 500 })
  })

  it('a window closed during a restore stays closed', () => {
    const st = during((s) => s.getState().close('term'))
    expect(st.getState().sets.dev.map((w) => w.app)).toEqual(['notes', 'code'])
    expect(win(st, 'code')).toMatchObject({ x: 24, y: 36 })
  })

  it('a window opened during a restore stays open', () => {
    const st = during((s) => s.getState().open('web'))
    expect(st.getState().sets.dev.map((w) => w.app)).toEqual(['notes', 'term', 'code', 'web'])
  })

  it.each<[string, (s: Store) => void]>([
    ['focus', (s) => s.getState().focus('notes')],
    ['minimize', (s) => s.getState().minimize('notes')],
    ['maximize', (s) => s.getState().toggleMax('notes')],
    ['nudge', (s) => s.getState().nudge('notes', 16, 0)],
    ['nudgeSize', (s) => s.getState().nudgeSize('notes', 16, 0)],
    ['drag start', (s) => s.getState().startDrag('notes', 'move', { x: 0, y: 0, rl: 0, rt: 0 }, 1)],
  ])('%s is not reverted by the restore timers', (_, act) => {
    const st = during(act)
    expect(win(st, 'term')).toMatchObject({ x: 560, y: 500 })
    expect(win(st, 'code')).toMatchObject({ x: 24, y: 36 })
  })
})

describe('workspaces and undo', () => {
  it('close and minimize can target a workspace other than the current one', () => {
    const { st } = mk()
    st.getState().setSpace('study')
    const study = st.getState().sets.study
    st.getState().close('web', 'dev')
    st.getState().minimize('code', 'dev')
    expect(win(st, 'web')).toBeUndefined()
    expect(win(st, 'code')?.min).toBe(true)
    expect(st.getState().sets.study).toEqual(study)
  })

  it.each([
    ['open', (st: Store) => st.getState().open('files')],
    ['close', (st: Store) => st.getState().close('web')],
    ['setSpace', (st: Store) => st.getState().setSpace('study')],
  ])('%s clears the arrangement undo', (_, act) => {
    const { st } = mk()
    st.getState().applyPreset('build')
    act(st)
    expect(st.getState().undo).toBeNull()
  })

  it('a restore drops the arrangement undo; it is undone from its toast or History', () => {
    const { st } = mk()
    st.getState().applyPreset('build')
    st.getState().restore('reel', 0)
    expect(st.getState().undo).toBeNull()
  })
})

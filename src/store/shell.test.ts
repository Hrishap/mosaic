import { describe, expect, it } from 'vitest'
import { createManualScheduler } from '../sim/scheduler'
import { initialShell } from '../shell/scenes'
import { createShellStore } from './shell'

const mk = () => {
  const sch = createManualScheduler()
  return { sch, st: createShellStore(sch, initialShell()) }
}
type Store = ReturnType<typeof mk>['st']
const win = (st: Store, app: string) => st.getState().sets.dev.find((w) => w.app === app)

describe('shell store', () => {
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

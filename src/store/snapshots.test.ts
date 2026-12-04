import { beforeEach, describe, expect, it } from 'vitest'
import { useHistory } from '../features/history/store'
import { snapshots } from '../shell/fixtures'
import { initialShell, sceneFromSearch } from '../shell/scenes'
import type { Win } from '../shell/types'
import { createManualScheduler, type Scheduler } from '../sim/scheduler'
import { swapScheduler, useShell } from './shell'

const initialHistory = useHistory.getState()
let sched: Scheduler
const st = () => useShell.getState()
const newest = () => useHistory.getState().entries[0]
const byApp = (w: { app: string }[]) => [...w].sort((a, b) => a.app.localeCompare(b.app))

// uids differ between two builds of the same layout
const bare = (wins: Win[]) => wins.map((w) => ({ ...w, uid: 0 }))

beforeEach(() => {
  swapScheduler((sched = createManualScheduler()))
  useHistory.setState(initialHistory, true)
  st().applyScene(initialShell())
})

describe('restore', () => {
  it('records a reversible entry, closes the layer and offers Undo on the toast', () => {
    const before = st().sets.dev
    st().setLayer('spaces')
    st().restore('dev', 2)
    sched.step(500)
    expect(st().layer).toBeNull()
    expect(st().undo).toBeNull()
    expect(newest()).toMatchObject({ cat: 'Workspace', title: 'Restored “Friday standup”', can: true, why: 'Undo returns the previous window layout. Windows opened or moved into this workspace since are closed. Files are not touched.' })
    expect(st().toast!.action!.label).toBe('Undo')
    st().toast!.action!.run()
    expect(st().sets.dev).toEqual(before)
    expect(newest().undone).toBe(true)
    expect(st().toast!.title).toBe('Layout undone')
    expect(st().toast!.action).toBeUndefined()
  })

  it('clears an older arrangement undo', () => {
    st().applyPreset('build')
    st().restore('dev', 2)
    expect(st().undo).toBeNull()
  })

  it('undo during the stagger leaves no half-placed layout', () => {
    const before = st().sets.dev
    st().restore('dev', 1)
    st().toast!.action!.run()
    sched.step(500)
    expect(st().sets.dev).toEqual(before)
  })

  it('a second Undo of the same restore says why and changes nothing', () => {
    st().restore('dev', 2)
    const { run } = st().toast!.action!
    run()
    st().close('code')
    const sets = st().sets
    run()
    expect(st().sets).toBe(sets)
    expect(st().toast!.body).toBe('This action was already undone.')
  })

  it('closes History when the snapshot lacks it, and Undo brings it back', () => {
    st().open('ledger')
    const before = st().sets.dev
    st().restore('dev', 2)
    sched.step(500)
    expect(st().sets.dev.some((w) => w.app === 'ledger')).toBe(false)
    st().toast!.action!.run()
    expect(byApp(st().sets.dev)).toEqual(byApp(before))
  })

  it('twice without stepping lands the first before the second', () => {
    st().restore('dev', 1)
    st().restore('dev', 2)
    sched.step(500)
    expect(bare(st().sets.dev)).toEqual(bare(snapshots().dev[2].wins))
    const data = newest().data as { kind: 'layout'; space: string; wins: Win[] }
    expect(data).toMatchObject({ kind: 'layout', space: 'dev' })
    expect(bare(data.wins)).toEqual(bare(snapshots().dev[1].wins))
  })

  it('then setSpace before stepping has landed the snapshot whole', () => {
    st().restore('dev', 2)
    st().setSpace('study')
    expect(bare(st().sets.dev)).toEqual(bare(snapshots().dev[2].wins))
  })

  it('the toast keeps the 7 s life', () => {
    st().restore('dev', 2)
    sched.step(6999)
    expect(st().toast).not.toBeNull()
    sched.step(1)
    expect(st().toast).toBeNull()
  })
})

describe('holding the toast', () => {
  it('a held action toast stays; release gives it a fresh 7 s', () => {
    st().restore('dev', 2)
    sched.step(5000)
    st().holdToast()
    sched.step(60000)
    expect(st().toast?.action).toBeDefined()
    st().releaseToast()
    sched.step(6999)
    expect(st().toast).not.toBeNull()
    sched.step(1)
    expect(st().toast).toBeNull()
  })

  it('a toast without an action keeps its own timer', () => {
    st().say('A', 'a', 'mint')
    sched.step(5000)
    st().holdToast()
    st().releaseToast()
    sched.step(2000)
    expect(st().toast).toBeNull()
  })
})

describe('saveSnapshot', () => {
  it('appends a copy, records a final entry and toasts', () => {
    st().saveSnapshot('dev')
    const list = st().snaps.dev
    expect(list).toHaveLength(4)
    expect(list[3]).toEqual({ name: 'Saved 14:23', when: 'Today, just now', missing: [], wins: st().sets.dev })
    expect(list[3].wins[0]).not.toBe(st().sets.dev[0])
    expect(newest()).toMatchObject({ cat: 'Workspace', can: false, why: 'A saved snapshot changes no windows or files.' })
    expect(st().toast!.title).toBe('Snapshot saved')
    expect(initialShell().snaps.dev).toHaveLength(3)
  })

  it('saves a pending restore whole, and the saved layout can be restored', () => {
    st().restore('dev', 1)
    st().saveSnapshot('dev')
    expect(bare(st().snaps.dev[3].wins)).toEqual(bare(snapshots().dev[1].wins))
    st().restore('dev', 0)
    st().restore('dev', 3)
    sched.step(500)
    expect(bare(st().sets.dev)).toEqual(bare(snapshots().dev[1].wins))
  })

  it('an empty workspace saves and restores as empty', () => {
    for (const w of st().sets.dev) st().close(w.app)
    st().saveSnapshot('dev')
    st().restore('dev', 0)
    st().restore('dev', 3)
    sched.step(500)
    expect(st().sets.dev).toEqual([])
  })
})

describe('spaces scene', () => {
  it('opens the Spaces layer', () => {
    const { id, state } = sceneFromSearch('?scene=spaces')
    expect(id).toBe('spaces')
    expect(state.layer).toBe('spaces')
  })
})

import { describe, expect, it } from 'vitest'
import { defaultData } from '../features/software/engine'
import { createManualScheduler } from '../sim/scheduler'
import { initialShell, sceneFromSearch } from '../shell/scenes'
import { createShellStore } from '../store/shell'
import { launcherApps } from './launcherApps'

describe('launcherApps', () => {
  const wins = initialShell().sets.dev
  it('lists apps of this workspace first, front to back, then the rest', () => {
    expect(launcherApps(wins, '', {}).slice(0, 4).map((a) => a.state)).toEqual(Array(4).fill('Running here'))
    const front = [...wins].sort((a, b) => b.z - a.z).map((w) => w.app)
    expect(launcherApps(wins, '', {}).map((a) => a.app)).toEqual([...front, 'files', 'pdf', 'ledger', 'settings', 'safe', 'modes', 'hub', 'room', 'agent'])
    expect(launcherApps(wins, '', {}).slice(4).map((a) => a.state)).toEqual(Array(9).fill('Open'))
  })
  it('matches a trimmed, case-insensitive substring of the name', () => {
    expect(launcherApps(wins, ' TERM ', {}).map((a) => a.app)).toEqual(['term', 'agent'])
    expect(launcherApps(wins, 'zzz', {})).toEqual([])
  })
  it('lists installed apps with a window, pinned first, and the store only when searched for', () => {
    const all = launcherApps(wins, '', defaultData().apps)
    expect(all[0]).toEqual({ app: 'x-firefox', state: 'Pinned' })
    const ids = all.map((a) => a.app)
    expect(ids).toContain('x-vlc')
    for (const hidden of ['x-blender', 'x-git', 'x-kernel', 'store']) expect(ids).not.toContain(hidden)
    expect(launcherApps(wins, 'soft', {}).map((a) => a.app)).toEqual(['store'])
  })
  it('lists Memory only when searched for, and the viewer never', () => {
    expect(launcherApps(wins, 'memory', {}).map((a) => a.app)).toEqual(['memory'])
    expect(launcherApps(wins, 'preview', {})).toEqual([])
  })
})

describe('layer state', () => {
  const make = () => createShellStore(createManualScheduler(), initialShell())
  it('scene=launcher opens the launcher', () => {
    expect(sceneFromSearch('?scene=launcher').state.layer).toBe('launcher')
    expect(initialShell().layer).toBeNull()
  })
  it('setLayer clears the menu and panel and cancels a drag', () => {
    const s = make()
    const before = s.getState().sets.dev.find((w) => w.app === 'code')!.x
    s.getState().openMenu({ kind: 'desk', x: 0, y: 0 })
    s.getState().startDrag('code', 'move', { x: 0, y: 0, rl: 0, rt: 0 }, 1)
    s.getState().moveDrag({ x: 40, y: 0 })
    s.setState({ panel: 'arrange' })
    s.getState().setLayer('launcher')
    expect(s.getState()).toMatchObject({ layer: 'launcher', menu: null, panel: null, drag: null, ghost: null })
    expect(s.getState().sets.dev.find((w) => w.app === 'code')!.x).toBe(before)
  })
  it.each([
    ['setSpace', (s: ReturnType<typeof make>) => s.getState().setSpace('study')],
    ['open', (s: ReturnType<typeof make>) => s.getState().open('files')],
    ['setPanel', (s: ReturnType<typeof make>) => s.getState().setPanel('arrange')],
    ['applyScene', (s: ReturnType<typeof make>) => s.getState().applyScene(initialShell())],
  ])('%s closes the layer', (_n, act) => {
    const s = make()
    s.getState().setLayer('launcher')
    act(s)
    expect(s.getState().layer).toBeNull()
  })
})

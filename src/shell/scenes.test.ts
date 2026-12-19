import { describe, expect, it, vi } from 'vitest'
import { createShellStore } from '../store/shell'
import { createManualScheduler } from '../sim/scheduler'
import { effectiveTheme, initialShell, isPanelLayer, sceneFromSearch, SCENE_IDS } from './scenes'
import { activeApp } from './engine'
import { snapshots } from './fixtures'
import { readFileSync } from 'node:fs'

describe('sceneFromSearch', () => {
  it.each(['?scene=nonsense', '', '?scene=', '?scene=work&scene=light', 'scene=arrange&scene=arrange', '?scene=Light', 'scene', '?scene', '?scene=%E0%A4%A'])(
    '%j falls back to work',
    (q) => expect(sceneFromSearch(q).id).toBe('work'),
  )
  it('non-string input falls back to work', () => {
    expect(sceneFromSearch(undefined as unknown as string).id).toBe('work')
  })
  it('agent scenes open the Hub window and name the page', () => {
    expect(sceneFromSearch('?scene=agentadd').agents).toBe('agentadd')
    expect(sceneFromSearch('?scene=hub').state.sets.dev.find((w) => w.app === 'hub')).toMatchObject({ x: 112, y: 52, w: 1180, h: 800 })
    expect(sceneFromSearch('?scene=agentadd').state.sets.dev.find((w) => w.app === 'hub')).toMatchObject({ x: 112, y: 40, w: 1160, h: 820 })
    expect(sceneFromSearch('?scene=agentlaunch').notify).toBe('agentlaunch')
    expect(sceneFromSearch('').agents).toBeNull()
  })
  it('arrange: build preset on dev with panel', () => {
    for (const q of ['?scene=arrange', 'scene=arrange']) {
      const { id, state } = sceneFromSearch(q)
      expect(id).toBe('arrange')
      expect(state.panel).toBe('arrange')
      expect(state.sets.dev.find((w) => w.app === 'code')).toMatchObject({ x: 16, y: 16, w: 808, h: 868 })
    }
  })
  it('search: the Search panel is open', () => {
    const { id, state } = sceneFromSearch('?scene=search')
    expect(id).toBe('search')
    expect(state.layer).toBe('search')
    expect(isPanelLayer(state.layer)).toBe(true)
    expect(([null, 'launcher', 'spaces'] as const).map(isPanelLayer)).toEqual([false, false, false])
  })
  it('command: the MOSAIC AI panel is open', () => {
    const { id, state } = sceneFromSearch('?scene=command')
    expect(id).toBe('command')
    expect(state.layer).toBe('command')
  })
  it('settings: the Settings window is in front on dev, with no layer or panel', () => {
    const { id, state } = sceneFromSearch('?scene=settings')
    expect(id).toBe('settings')
    const w = state.sets.dev.find((q) => q.app === 'settings')!
    expect(w).toMatchObject({ x: 220, y: 70, w: 960, h: 700, min: false })
    expect(activeApp(state.sets.dev)).toBe('settings')
    expect(state).toMatchObject({ layer: null, panel: null })
  })
  it('safe: the Safe Space window is in front on dev at 120, 56, 1130 by 780', () => {
    const { id, state } = sceneFromSearch('?scene=safe')
    expect(id).toBe('safe')
    expect(state.sets.dev.find((q) => q.app === 'safe')).toMatchObject({ x: 120, y: 56, w: 1130, h: 780, min: false })
    expect(activeApp(state.sets.dev)).toBe('safe')
    expect(state).toMatchObject({ layer: null, panel: null })
  })
  it('light sets the override only; work has none', () => {
    expect(sceneFromSearch('?scene=light').state.themeOverride).toBe('light')
    expect(sceneFromSearch('').state.themeOverride).toBeNull()
    expect(effectiveTheme('dark', 'light')).toBe('light')
    expect(effectiveTheme('dark', null)).toBe('dark')
  })
  it('never touches localStorage, for every scene or applyScene', () => {
    const calls: string[] = []
    const fake = {
      getItem: () => (calls.push('get'), null),
      setItem: () => void calls.push('set'),
      removeItem: () => void calls.push('remove'),
    }
    vi.stubGlobal('localStorage', fake)
    vi.stubGlobal('window', { localStorage: fake })
    try {
      const shell = createShellStore(createManualScheduler(), initialShell())
      for (const q of ['', '?scene=work', '?scene=arrange', '?scene=light']) {
        shell.getState().applyScene(sceneFromSearch(q).state)
      }
      expect(calls).toEqual([])
    } finally {
      vi.unstubAllGlobals()
    }
  })
  it('fixtures are fresh per call', () => {
    const a = snapshots()
    a.dev[0].wins[0].x = -999
    expect(snapshots().dev[0].wins[0].x).toBe(566)
    expect(initialShell().sets.dev).not.toBe(initialShell().sets.dev)
  })
})

describe('session scenes', () => {
  it('maps each session scene to a session state and the desktop state under it', () => {
    expect(sceneFromSearch('?scene=boot')).toMatchObject({ id: 'boot', session: { phase: 'boot', hold: true } })
    expect(sceneFromSearch('?scene=setupreview').session).toEqual({ phase: 'setup', step: 'review' })
    expect(sceneFromSearch('?scene=work').session).toBeNull()
    expect(sceneFromSearch('?scene=light').session).toBeNull()
    expect(sceneFromSearch('?scene=constructor').id).toBe('work')
  })
  it('reading a scene never touches storage', () => {
    const get = vi.fn(), set = vi.fn()
    vi.stubGlobal('window', { localStorage: { getItem: get, setItem: set } })
    sceneFromSearch('?scene=startup')
    vi.unstubAllGlobals()
    expect(get).not.toHaveBeenCalled()
    expect(set).not.toHaveBeenCalled()
  })
})

describe('software scenes', () => {
  it.each(['store', 'storeDetail', 'storeInstall', 'storeInstalled', 'storeUpdates', 'storePerms', 'storeSources'])('%s: one Software Center window in front on dev', (id) => {
    const r = sceneFromSearch(`?scene=${id}`)
    expect(r.software).toBe(id)
    expect(r.state.sets.dev.filter((w) => w.app === 'store')).toEqual([expect.objectContaining({ x: 56, y: 36, w: 1260, h: 828, min: false })])
    expect(activeApp(r.state.sets.dev)).toBe('store')
  })
  it('other scenes carry no software view', () => expect(sceneFromSearch('?scene=settings').software).toBeNull())
})

describe('agent workspace scenes', () => {
  it.each(['agentwork', 'agentapproval'])('%s: the workspace arrangement on dev, no Hub', (id) => {
    const r = sceneFromSearch(`?scene=${id}`)
    expect(r.id).toBe(id)
    expect([r.agents, r.notify]).toEqual([id, id])
    const open = r.state.sets.dev.filter((w) => !w.min).map((w) => w.app).sort()
    expect(open).toEqual(['agent', 'code', 'git', 'project', 'session', 'web'])
    expect(r.state.sets.dev.some((w) => w.app === 'hub')).toBe(false)
  })
})

describe('room desktop scene', () => {
  it('roomdesk: four visible windows at the source layout', () => {
    const r = sceneFromSearch('?scene=roomdesk')
    expect(r.rooms).toBe('roomdesk')
    expect(r.state.sets.dev.filter((w) => !w.min).map((w) => w.app).sort()).toEqual(['code', 'room', 'roomrev', 'term'])
  })
})

// bench: documented non-goal of Phase 6, so it has no scene.
const NOT_SCENES = new Set(['bench'])

describe('scene list', () => {
  it('every non-wildcard id in docs/04 is a scene', () => {
    const doc = readFileSync('docs/04-screens.md', 'utf8')
    const ids = [...doc.matchAll(/\| `([A-Za-z0-9*]+)`/g)].map((m) => m[1]).filter((id) => !id.includes('*') && !NOT_SCENES.has(id))
    expect(ids.length).toBeGreaterThan(70)
    const missing = ids.filter((id) => !(SCENE_IDS as string[]).includes(id))
    expect(missing).toEqual([])
  })

  it('has no duplicates and the anchor scenes', () => {
    expect(new Set(SCENE_IDS).size).toBe(SCENE_IDS.length)
    for (const id of ['work', 'boot', 'roomdesk']) expect(SCENE_IDS).toContain(id)
  })
})

import { beforeEach, describe, expect, it } from 'vitest'
import { createManualScheduler, type Scheduler } from '../../sim/scheduler'
import { initialShell } from '../../shell/scenes'
import { swapScheduler, useShell } from '../../store/shell'
import { useHistory } from '../history/store'
import { useNotify } from '../notify/store'
import { useQuick } from '../quick/store'
import { useAgents } from '../agents/store'
import { createModesStore, useModes } from './store'

const KEY = 'mosaic.modes.v1'
const memory = () => {
  const data = new Map<string, string>()
  return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) }
}
const initialHistory = useHistory.getState()
const switches = () => useHistory.getState().entries.filter((e) => e.title.startsWith('Switched to'))
// Everything a review must leave alone.
const world = () => { const sh = useShell.getState(); return JSON.parse(JSON.stringify({ sets: sh.sets, current: sh.current, rules: useNotify.getState().rules, focus: useQuick.getState().focus, focusMin: useQuick.getState().focusMin })) }

let sched: Scheduler
let storage: ReturnType<typeof memory>
let phase: string
let visiting: boolean
let s: ReturnType<typeof createModesStore>
const m = () => s.getState()
const run = () => { for (let i = 0; i < 40; i++) sched.step(400) }
const done = () => { m().review('study'); m().apply(); run() }

beforeEach(() => {
  sched = createManualScheduler()
  swapScheduler(createManualScheduler())
  storage = memory()
  phase = 'desktop'
  visiting = false
  s = createModesStore(sched, storage, { phase: () => phase, visiting: () => visiting })
  useHistory.setState(initialHistory, true)
  useNotify.getState().reset()
  useQuick.getState().reset()
  useAgents.getState().reset()
  useModes.getState().reset()
  useShell.getState().applyScene(initialShell())
})

describe('review', () => {
  it('changes nothing: toggling, stopping and closing leave windows, rules and Focus as they were', () => {
    const before = world()
    m().review('study')
    expect(useShell.getState().layer).toBe('modereview')
    m().toggle('space')
    m().skipAll(true)
    m().setSource('config')
    m().closeReview()
    expect(useShell.getState().layer).toBeNull()
    expect(world()).toEqual(before)
    expect(storage.data.has(KEY)).toBe(false)
  })
})

describe('apply', () => {
  it('runs one item per step, ends done with one undoable History entry', () => {
    m().review('study')
    m().apply()
    expect(m().run?.state).toBe('running')
    expect(m().run?.at).toBe(0)
    sched.step(400)
    expect(m().run?.at).toBe(1)
    run()
    expect(m().run?.state).toBe('done')
    expect(m().active).toBe('study')
    const e = switches()
    expect(e).toHaveLength(1)
    expect(e[0]).toMatchObject({ title: 'Switched to Study mode', can: true })
    expect(storage.data.has(KEY)).toBe(true)
  })
  it('stop then resume finishes', () => {
    m().review('study')
    m().apply()
    sched.step(400)
    m().stop()
    expect(m().run?.state).toBe('interrupted')
    const at = m().run!.at
    run()
    expect(m().run?.at).toBe(at)
    m().resume()
    run()
    expect(m().run?.state).toBe('done')
  })
  it('a lock mid-run marks it interrupted and no step runs afterwards', () => {
    m().review('study')
    m().apply()
    sched.step(400)
    phase = 'locked'
    sched.step(400)
    expect(m().run?.state).toBe('interrupted')
    const at = m().run!.at
    phase = 'desktop'
    run()
    expect(m().run?.at).toBe(at)
  })
  it('a second apply while a run is not done reopens the review instead', () => {
    m().review('study')
    m().apply()
    m().stop()
    useShell.getState().setLayer(null)
    const run0 = m().run
    m().apply()
    expect(useShell.getState().layer).toBe('modereview')
    expect(m().run).toBe(run0)
  })
  it('quickSwitch changes settings only: no window, no workspace', () => {
    const wins = JSON.stringify(useShell.getState().sets)
    m().quickSwitch('study')
    run()
    expect(JSON.stringify(useShell.getState().sets)).toBe(wins)
    expect(useShell.getState().current).toBe('dev')
    expect(m().active).toBe('study')
  })
})

describe('undo', () => {
  it('restores settings, workspace and window frames, and leaves opened apps open', () => {
    const before = world()
    done()
    const opened = (useShell.getState().sets.study ?? []).length
    expect(opened).toBeGreaterThan(0)
    m().undo()
    const after = world()
    expect(after.current).toBe(before.current)
    expect(after.rules).toEqual(before.rules)
    expect(after.focus).toBe(before.focus)
    expect((useShell.getState().sets.study ?? []).length).toBe(opened)
    expect(m().active).toBe('developer')
    expect(switches()[0].undone).toBe(true)
  })
  it('refuses anything but the latest switch, with a toast', () => {
    done()
    const first = switches()[0].id
    m().review('creator')
    m().apply()
    run()
    expect(m().undoEntry(first)).toMatchObject({ ok: false })
    expect(useShell.getState().toast).not.toBeNull()
    expect(m().active).toBe('creator')
  })
  it('does not crash when the active custom mode was deleted', () => {
    m().duplicate('developer')
    const id = m().list.find((x) => x.custom)!.id
    m().review(id)
    m().apply()
    run()
    expect(m().active).toBe(id)
    m().remove(id)
    expect(m().active).toBeNull()
    expect(() => m().undo()).not.toThrow()
    expect(m().list.some((x) => x.id === id)).toBe(false)
  })
  it('never deletes a built-in mode', () => {
    m().remove('developer')
    expect(m().list.some((x) => x.id === 'developer')).toBe(true)
  })
})

describe('visits and scenes', () => {
  it('a guest or safe visit starts with no active mode and saves nothing; leave returns the own data', () => {
    done()
    const saved = storage.data.get(KEY)
    visiting = true
    const n = m().list.length
    m().visit()
    expect(m().active).toBeNull()
    m().duplicate('developer')
    expect(storage.data.get(KEY)).toBe(saved)
    m().leave()
    expect(m().active).toBe('study')
    expect(m().list).toHaveLength(n)
  })
  it('a scene writes nothing', () => {
    m().load('modes')
    m().duplicate('developer')
    expect(storage.data.has(KEY)).toBe(false)
  })
  it('idle marks a running run interrupted and drops a finished one', () => {
    m().review('study')
    m().apply()
    m().idle()
    expect(m().run?.state).toBe('interrupted')
    m().resume()
    run()
    m().idle()
    expect(m().run).toBeNull()
  })
  it('reset clears the saved key', () => {
    done()
    expect(storage.data.has(KEY)).toBe(true)
    m().reset()
    expect(storage.data.has(KEY)).toBe(false)
    expect(m().active).toBe('developer')
  })
})

describe('preferred coding agent', () => {
  const prefer = () => { m().editMode('study'); m().field('agent', 'gemini'); m().save() }
  const def = () => useAgents.getState().def

  it('changes the default only when the previewed change is applied, starts and sends nothing, and Undo restores it', () => {
    prefer()
    const sessions = useAgents.getState().sessions, notes = useNotify.getState().list
    m().review('study')
    expect(def()).toBe('claude')
    m().apply(); run()
    expect(def()).toBe('gemini')
    expect(useAgents.getState().sessions).toBe(sessions)
    expect(useNotify.getState().list).toBe(notes)
    m().undo()
    expect(def()).toBe('claude')
  })
  it('leaves a default chosen by hand alone when the switch did not change it', () => {
    done()
    useAgents.getState().makeDefault('gemini')
    m().undo()
    expect(def()).toBe('gemini')
  })
  const halfway = () => { prefer(); m().review('study'); m().apply(); sched.step(400); m().stop() }
  it('lists an agent disconnected during an interrupted switch as not offered, not as applied', () => {
    halfway()
    const planned = m().run!.items.length
    useAgents.getState().disconnect('gemini')
    m().resume(); run()
    expect(def()).toBe('claude')
    expect(m().run!.items.some((i) => i.key === 'agent')).toBe(false)
    expect(m().run!.blocked).toContain('Make Gemini CLI the default agent')
    expect(m().run!.at).toBe(planned - 1)
  })
  it('keeps a default picked by hand when Undo comes before the agent item ran', () => {
    halfway()
    useAgents.getState().makeDefault('codex')
    m().abandon(true)
    expect(def()).toBe('codex')
  })
  it('is not changed by a quiet switch, which has no preview', () => {
    prefer()
    m().quickSwitch('study'); run()
    expect(m().run?.state).toBe('done')
    expect(def()).toBe('claude')
  })
  it('preferences save per mode, and a new session follows the active mode', () => {
    const a = useAgents.getState()
    a.edit({ byMode: { developer: 'gemini' } }); a.savePrefs()
    const g = useModes.getState()
    expect(g.list.find((x) => x.id === 'developer')!.agent).toBe('gemini')
    expect(useAgents.getState().opts).not.toHaveProperty('byMode')
    useModes.setState({ active: 'developer' })
    useAgents.getState().newSession()
    expect(useAgents.getState().form).toMatchObject({ agent: 'gemini', why: 'preferred in Developer mode' })
  })
})

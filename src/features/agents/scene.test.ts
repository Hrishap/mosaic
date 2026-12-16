import { expect, it, vi } from 'vitest'
import { sceneFromSearch } from '../../shell/scenes'
import { createManualScheduler } from '../../sim/scheduler'
import { swapScheduler } from '../../store/shell'
import { useNotify } from '../notify/store'
import { useAgents } from './store'

// The app stores take their storage when imported, so it has to exist before that.
const data = vi.hoisted(() => {
  const data = new Map<string, string>()
  Object.assign(globalThis, { window: { localStorage: { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) } } })
  return data
})

it('acting in an agent scene leaves the stored notifications alone', () => {
  const sched = createManualScheduler()
  swapScheduler(sched)
  useNotify.getState().readAll() // the person's own stored notifications
  const stored = data.get('mosaic.notify.v1')
  expect(stored).toBeDefined()

  useNotify.getState().load(sceneFromSearch('?scene=hub').notify) // as page.tsx does
  useAgents.getState().load('agentsessions')
  useAgents.getState().focusSession('s5')
  sched.step(2400)
  expect(useNotify.getState().list[0]).toMatchObject({ type: 'approval', dest: { session: 's5' } })
  useAgents.getState().stopSession('s5')
  expect(data.get('mosaic.notify.v1')).toBe(stored)
})

it('agentwork: Claude is waiting at its second request, Codex is running', () => {
  swapScheduler(createManualScheduler())
  useAgents.getState().load('agentwork')
  const { sessions, focus, fileView } = useAgents.getState()
  expect(sessions.slice(0, 2).map((q) => [q.id, q.phase])).toEqual([['s4', 'waiting'], ['s5', 'working']])
  expect(sessions[0].activity.some(([, t]) => t.startsWith('Ran: '))).toBe(true)
  expect([focus, fileView]).toEqual(['s4', true])
  expect(sceneFromSearch('?scene=agentwork').state.sets.dev.some((w) => w.app === 'hub')).toBe(false)
})

it('agentapproval: Claude is stopped at its first request with the sheet open', () => {
  swapScheduler(createManualScheduler())
  useAgents.getState().load('agentapproval')
  const { sessions, sheet } = useAgents.getState()
  expect(sessions.slice(0, 2).map((q) => [q.id, q.phase])).toEqual([['s4', 'waiting'], ['s5', 'working']])
  expect(sheet).toEqual({ kind: 'session', agent: 'claude', sid: 's4' })
})

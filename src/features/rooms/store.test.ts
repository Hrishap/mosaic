import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useAgents } from '../agents/store'
import { useHistory } from '../history/store'
import { createRoomStore } from './store'

const memory = () => {
  const kept = new Map<string, string>()
  return { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k), kept }
}
vi.stubGlobal('window', globalThis) // toasts set timers on window
let visiting = false
const make = (storage = memory()) => ({ storage, s: createRoomStore(storage, { visiting: () => visiting }) })
const saved = (storage: ReturnType<typeof memory>) => storage.kept.get('mosaic.rooms.v1')
const titles = () => useHistory.getState().entries.map((e) => e.title)

beforeEach(() => {
  visiting = false
  // Codex ships signed out; the default draft needs it.
  useAgents.setState((a) => ({ st: { ...a.st, codex: 'ready' }, share: { ...a.share, codex: true } }))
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

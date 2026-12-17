import { describe, expect, it } from 'vitest'
import {
  addSlot, advance, answer, createProject, filesOf, gateOf, initialRooms, newDraft, parseRooms, patchSlot, projectsOf,
  run, sampleRooms, serializeRooms, startDraft, statusOf, switchProject, testsOf, toggleDep, type Gate, type Room,
} from './engine'

const open: Gate = { limits: {}, ready: () => true, share: () => true }
const P = projectsOf([])
const sample = (id: string) => sampleRooms().find((r) => r.id === id)!
const status = (r: Room) => statusOf(r, filesOf(P, r))[0]
const fresh = () => startDraft(initialRooms(), newDraft('devpulse'), open)
const started = () => {
  const out = fresh()
  if ('error' in out) throw new Error(out.error)
  return out.room
}
const gateNow = (r: Room) => {
  const files = filesOf(P, r)
  return gateOf(r, files, testsOf(r, files))
}
const accept = (r: Room, pick: string | null): Room => ({
  ...r,
  review: Object.fromEntries(filesOf(P, r).map((f) => [f.path, { state: 'accepted' as const, pick: f.conflict ? pick : null, manual: null }])),
})

describe('samples', () => {
  it('have the listed states, and r1 a conflict in pulse.ts', () => {
    expect(sampleRooms().map((r) => [r.id, status(r)])).toEqual([['r1', 'Review required'], ['r3', 'Working'], ['r5', 'Needs attention'], ['r4', 'Empty'], ['r2', 'Completed']])
    expect(filesOf(P, sample('r1')).filter((f) => f.conflict).map((f) => f.path)).toEqual(['src/api/pulse.ts'])
  })
})

describe('starting a room', () => {
  const fail = (draft = newDraft('devpulse'), gate = open) => {
    const out = startDraft(initialRooms(), draft, gate)
    return 'error' in out ? [out.step, out.error] : null
  }

  it('starts the default draft with queued tasks', () => {
    expect(started().tasks.map((t) => t.st)).toEqual(['queued', 'queued', 'queued'])
    expect(status(started())).toBe('Queued')
  })

  it('refuses what the person has to fix first', () => {
    const d = newDraft('devpulse')
    expect(fail({ ...d, name: ' ' })).toEqual([2, 'Give the room a name.'])
    expect(fail(d, { ...open, ready: (a) => a !== 'codex' })?.[1]).toMatch(/^Codex is not connected/)
    expect(fail(d, { ...open, share: (a) => a !== 'gemini' })?.[1]).toMatch(/Sending content to Google is off/)
    expect(fail(patchSlot(d, 'a1', { text: '' }))?.[0]).toBe(4)
    expect(fail(patchSlot(patchSlot(d, 'a1', { title: 'Same' }), 'a2', { title: 'Same' }))).toBeNull() // different agents, different names
    expect(fail(patchSlot(addSlot(d, 'claude'), 'a4', { title: d.agents[0].title, branch: d.agents[0].branch }))?.[1]).toMatch(/same working copy name/)
  })

  it('refuses text that looks like a secret', () => {
    const d = newDraft('devpulse')
    for (const bad of [{ ...d, objective: 'token=abc123' }, patchSlot(d, 'a2', { text: 'use password: hunter2' }), patchSlot(d, 'a1', { files: 'api_key=1' })])
      expect(fail(bad)?.[1]).toMatch(/keys and passwords/)
    expect(createProject(initialRooms(), { ...d, newName: 'secret=x' })).toMatchObject({ error: expect.stringMatching(/keys and passwords/) })
  })

  it('allows an empty room', () => {
    const out = startDraft(initialRooms(), { ...newDraft('devpulse'), agents: [] }, open)
    expect('room' in out && status(out.room)).toBe('Empty')
  })

  it('refuses a dependency cycle', () => {
    const one = toggleDep(newDraft('devpulse'), 'a1', 'a2')
    expect(toggleDep(one, 'a2', 'a1')).toMatchObject({ err: 'That would make the tasks wait for each other.' })
  })

  it('takes at most five agents, and a new project once', () => {
    const five = addSlot(addSlot(newDraft('devpulse'), 'claude'), 'claude')
    expect(addSlot(five, 'claude').agents).toHaveLength(5)
    const made = createProject(initialRooms(), { ...newDraft('devpulse'), newName: 'My App' })
    if ('error' in made) throw new Error(made.error)
    expect(made.draft.project).toBe('p-my-app')
    expect(createProject(made.data, { ...made.draft, newName: 'my app' })).toHaveProperty('error')
    expect(switchProject(made.draft, 'moodmenu', projectsOf(made.data.projects)).agents.map((a) => a.agent)).toEqual(['claude', 'codex'])
  })
})

describe('a task step', () => {
  const upToAsk = (r: Room, id: string, gate = open) => run(P, r, { t1: id === 't1' ? 99 : 0, t2: id === 't2' ? 99 : 0, t3: id === 't3' ? 99 : 0 }, null, gate)

  it('asks, and an answer for the room covers that task only', () => {
    const r = upToAsk(started(), 't1')
    expect(r.tasks[0].st).toBe('waiting')
    const after = answer(P, r, 't1', 'room', open)
    expect(after.tasks[0].grants).toEqual({ run: true })
    expect(after.tasks[1].grants).toEqual({})
  })

  it('carries on without a denied step', () => {
    const r = answer(P, upToAsk(started(), 't1'), 't1', 'deny', open)
    expect(r.tasks[0]).toMatchObject({ st: 'working', denied: ['run npm test'] })
  })

  it('skips a command the agent’s limits turn off, even after asking', () => {
    const off: Gate = { ...open, limits: { claude: { run: 'off' } } }
    expect(upToAsk(started(), 't1', off).tasks[0]).toMatchObject({ st: 'done', denied: ['run npm test'] })
    expect(answer(P, upToAsk(started(), 't1'), 't1', 'once', off).tasks[0].denied).toEqual(['run npm test'])
  })

  it('stops the task when reading, editing, sharing or the connection is taken away', () => {
    for (const gate of [{ ...open, limits: { claude: { read: 'off' as const } } }, { ...open, limits: { claude: { edit: 'off' as const } } }, { ...open, share: () => false }, { ...open, ready: () => false }]) {
      const out = advance(P, started(), 't1', gate)
      expect(out.room.tasks[0].st).toBe('stopped')
      expect(out.room.tasks[0].last).not.toBe('')
      expect(answer(P, upToAsk(started(), 't1'), 't1', 'once', gate).tasks[0].st).toBe('stopped')
    }
  })
})

describe('a room that is not running', () => {
  it('is neither stepped nor answered', () => {
    const r = { ...started(), phase: 'stopped' as const }
    expect(advance(P, r, 't1', open).room).toBe(r)
    const asked = run(P, started(), { t2: 0, t3: 0 }, null, open)
    expect(answer(P, { ...asked, phase: 'closed' }, 't1', 'once', open).tasks[0].st).toBe('waiting')
  })

  it('skips the network when it is off, but never the folder request', () => {
    const r = run(P, started(), {}, null, { ...open, limits: { gemini: { net: 'off' }, codex: { net: 'off', run: 'off' } } })
    expect(r.tasks[2].denied).toEqual(['access the internet'])
    expect(r.tasks[1].st).toBe('waiting')
  })
})

describe('the merge gate', () => {
  it('gives each reason in order', () => {
    expect(gateNow(started())).toBe('working')
    expect(gateNow(sample('r4'))).toBe('empty')
    const r1 = sample('r1')
    expect(gateNow(r1)).toBe('conflict')
    expect(gateNow({ ...r1, review: { 'src/api/pulse.ts': { state: 'none', pick: 't1', manual: null } } })).toBe('incomplete')
    const rejected = { ...r1, review: Object.fromEntries(filesOf(P, r1).map((f) => [f.path, { state: 'rejected' as const, pick: null, manual: null }])) }
    expect(gateNow(rejected)).toBe('nothing')
    expect(gateNow(accept(r1, 't1'))).toBe('tests') // Claude Code's version does not check res.ok
    expect(gateNow(accept(r1, 't2'))).toBe('ready')
  })
})

describe('saved rooms', () => {
  it('round trip', () => {
    const data = { ...initialRooms(), view: 'room' as const, sel: 'r4' }
    expect(parseRooms(serializeRooms(data))).toEqual(data)
  })

  it('are thrown away when broken or tampered with', () => {
    const good = JSON.parse(serializeRooms(initialRooms()))
    const bad = (patch: (v: typeof good) => void) => { const v = structuredClone(good); patch(v); return parseRooms(JSON.stringify(v)) }
    expect(parseRooms('{')).toBeNull()
    expect(parseRooms(null)).toBeNull()
    expect(bad((v) => (v.v = 2))).toBeNull()
    expect(bad((v) => (v.rooms[0].tasks[0].agent = 'agy2'))).toBeNull()
    expect(bad((v) => (v.rooms[0].tasks[0].st = 'sleeping'))).toBeNull()
    expect(bad((v) => (v.rooms[0].project = 'nowhere'))).toBeNull()
    expect(bad((v) => delete v.rooms[0].events)).toBeNull()
    expect(bad((v) => (v.sel = 'gone'))).toMatchObject({ sel: null, view: 'list' })
  })

  it('drop a draft that would crash or confuse the setup screens', () => {
    const stored = (patch: object) => parseRooms(serializeRooms({ ...initialRooms(), view: 'setup', draft: { ...newDraft('devpulse'), ...patch } }))
    for (const step of [0, 7, 2.5]) expect(stored({ step })).toMatchObject({ view: 'list', draft: null })
    const twice = newDraft('devpulse').agents
    expect(stored({ agents: [twice[0], twice[0]] })?.draft).toBeNull()
    expect(stored({ seq: 1 })?.draft?.seq).toBe(4)
  })

  it('never hand out a room id twice, resume a cut-off merge at its preview, and reject impossible tasks', () => {
    const data = initialRooms()
    expect(parseRooms(serializeRooms({ ...data, seq: 1 }))?.seq).toBe(6)
    const merging = data.rooms.map((r) => ({ ...r, merge: { ...r.merge, stage: 'merging' as const } }))
    expect(parseRooms(serializeRooms({ ...data, rooms: merging }))?.rooms[0].merge.stage).toBe('preview')
    expect(parseRooms(serializeRooms({ ...data, rooms: [data.rooms[0], data.rooms[0]] }))).toBeNull()
    const waiting = data.rooms.map((r) => ({ ...r, tasks: r.tasks.map((t) => ({ ...t, st: 'waiting' as const, i: 99 })) }))
    expect(parseRooms(serializeRooms({ ...data, rooms: waiting }))).toBeNull()
  })

  it('never hold a secret from an unfinished draft', () => {
    const d = patchSlot({ ...newDraft('devpulse'), objective: 'token=abc123' }, 'a1', { text: 'password=hunter2' })
    const text = serializeRooms({ ...initialRooms(), view: 'setup', draft: d })
    expect(text).not.toContain('abc123')
    expect(text).not.toContain('hunter2')
  })
})

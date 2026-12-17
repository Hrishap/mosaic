import { describe, expect, it } from 'vitest'
import * as a from './actions'
import { advance, filesOf, makeRoom, projectsOf, run, stopRoom, type Gate, type Room } from './engine'

const P = projectsOf([])
const ALL: Gate = { limits: {}, ready: () => true, share: () => true }
const room = () => makeRoom(P, 'r9', 'devpulse', 'Test', ['claude', 'codex', 'gemini'])
const task = (r: Room, id: string) => r.tasks.find((t) => t.id === id)!
const ok = (out: a.Out): Room => { if ('error' in out) throw new Error(out.error); return out }
const why = (out: a.Out) => ('error' in out ? out.error : '')
const fields = { title: 'New title', text: 'Do it', expect: '', priority: 'High' }
const added = { agent: 'claude' as const, title: 'More', text: 'Look', priority: 'Normal', deps: [] }

describe('room task actions', () => {
  it('pause then resume keeps progress', () => {
    const r = run(P, room(), { t1: 2, t2: 0, t3: 0 }, null, ALL)
    const paused = a.pause(r, 't1')
    expect(task(paused, 't1').st).toBe('paused')
    const back = a.resume(paused, 't1')
    expect([task(back, 't1').st, task(back, 't1').i]).toEqual(['working', task(r, 't1').i])
    const unstarted = a.resume(a.pause(a.resume(a.pause(r, 't2'), 't2'), 't2'), 't2')
    expect(task(unstarted, 't2').st).toBe('queued')
  })

  it('retry drops only its own review decisions', () => {
    const r = run(P, room(), {}, 'once', ALL)
    const review = Object.fromEntries(filesOf(P, r).map((f) => [f.path, { state: 'accepted' as const, pick: null, manual: null }]))
    const out = ok(a.retry(P, { ...r, review, merge: { stage: 'preview', ack: false, ok: true, snapshot: 'x' } }, 't1', ALL))
    expect(Object.keys(out.review)).toContain('tests/errors.test.ts')
    expect(Object.keys(out.review)).not.toContain('src/api/cache.ts')
    expect([out.merge.stage, task(out, 't1').i, task(out, 't1').log, task(out, 't1').st]).toEqual(['none', 0, [], 'queued'])
  })

  it('retry and reassign forget that the discarded session got the shared instruction', () => {
    const r = run(P, ok(a.shareNote(room(), 'Keep compatibility.')), {}, 'once', ALL)
    expect(r.shared[0].got).toContain('t1')
    const retried = ok(a.retry(P, r, 't1', ALL))
    const moved = ok(a.reassign(P, a.stopTask(r, 't1'), 't1', 'codex', ALL))
    for (const out of [retried, moved]) {
      expect(out.shared[0].got).not.toContain('t1')
      expect(out.shared[0].got).toContain('t2')
    }
  })

  it('retry and reassign refuse an agent that is not connected or sharing', () => {
    for (const gate of [{ ...ALL, ready: () => false }, { ...ALL, share: () => false }]) {
      expect(why(a.retry(P, room(), 't1', gate))).not.toBe('')
      expect(why(a.reassign(P, room(), 't1', 'codex', gate))).not.toBe('')
    }
  })

  it('reassign refuses a working or waiting task, and gives a new branch and empty grants', () => {
    const working = advance(P, room(), 't1', ALL).room
    expect(why(a.reassign(P, working, 't1', 'codex', ALL))).toBe('Pause or stop the task before giving it to another agent.')
    const granted = { ...working, tasks: working.tasks.map((t) => ({ ...t, grants: { run: true } })) }
    const t = task(ok(a.reassign(P, a.pause(granted, 't1'), 't1', 'codex', ALL)), 't1')
    expect([t.agent, t.st, t.grants, t.i]).toEqual(['codex', 'paused', {}, 0])
    expect(t.branch).toMatch(/^agent\/codex-/)
  })

  it('a prerequisite cannot be added to a started task or make a cycle', () => {
    const working = advance(P, room(), 't1', ALL).room
    expect(why(a.toggleTaskDep(working, 't1', 't2'))).toContain('already started')
    const chained = ok(a.toggleTaskDep(room(), 't2', 't1'))
    expect(why(a.toggleTaskDep(chained, 't1', 't2'))).toBe('That would make the tasks wait for each other.')
    expect(task(ok(a.toggleTaskDep(chained, 't2', 't1')), 't2').deps).toEqual([])
  })

  it('a sixth task is refused', () => {
    const five = ok(a.addTask(ok(a.addTask(room(), added, ALL)), added, ALL))
    expect(five.tasks.map((t) => t.id)).toEqual(['t1', 't2', 't3', 't4', 't5'])
    expect(new Set(five.tasks.map((t) => t.branch)).size).toBe(5)
    expect(why(a.addTask(five, added, ALL))).toBe('Five tasks is the limit in this prototype.')
  })

  it('secrets are refused', () => {
    const r = room(), s = 'token=abc123'
    for (const out of [a.editTask(r, 't1', { ...fields, text: s }), a.editTask(r, 't1', { ...fields, expect: s }), a.addTask(r, { ...added, title: s }, ALL), a.shareNote(r, s), a.message(r, 't1', s)])
      expect(why(out)).toContain('keys and passwords')
  })

  it('a closed or merged room refuses every action', () => {
    for (const phase of ['closed', 'merged'] as const) {
      const r: Room = { ...a.pause(room(), 't2'), phase }
      const outs = [a.pause(r, 't1'), a.resume(r, 't2'), a.stopTask(r, 't1'), a.failTask(r, 't1'), a.retry(P, r, 't1', ALL), a.resumeRoom(r), a.editTask(r, 't1', fields), a.reassign(P, r, 't1', 'codex', ALL), a.toggleTaskDep(r, 't1', 't2'), a.addTask(r, added, ALL), a.shareNote(r, 'x'), a.message(r, 't1', 'x')]
      for (const out of outs) expect(out).toBe(r)
    }
  })

  it('stopping a room stops queued, working, waiting and paused tasks only, and resumeRoom reopens it', () => {
    const done = run(P, room(), { t2: 0, t3: 0 }, 'once', ALL)
    const out = stopRoom(a.pause(done, 't2'), 'Stopped')
    expect(out.tasks.map((t) => t.st)).toEqual(['done', 'stopped', 'stopped'])
    expect(a.resumeRoom(out).phase).toBe('running')
  })
})

import { describe, expect, it } from 'vitest'
import * as actions from './actions'
import type { Out } from './actions'
import { filesOf, gateOf, initialRooms, parseRooms, projectsOf, serializeRooms, testsOf, type Room } from './engine'
import * as v from './review'

const P = projectsOf([])
const PULSE = 'src/api/pulse.ts'
const sample = (id: string) => initialRooms().rooms.find((r) => r.id === id)!
const ok = (out: Out): Room => { if ('error' in out) throw new Error(out.error); return out }
const why = (out: Out) => ('error' in out ? out.error : '')
const gate = (r: Room) => { const f = filesOf(P, r); return gateOf(r, f, testsOf(r, f)) }
const reviewed = (pick: string) => ok(v.acceptRest(P, ok(v.pickVersion(P, sample('r1'), PULSE, pick))))
const readyPreview = () => ok(v.tickConfirm(ok(v.openPreview(P, reviewed('t2')))))
const merged = () => v.finishMerge(P, ok(v.startMerge(P, readyPreview(), false)))

describe('review decisions', () => {
  it('are refused on a merged or closed room', () => {
    for (const r of [sample('r2'), { ...sample('r1'), phase: 'closed' as const }]) {
      expect(ok(v.setVerdict(P, r, PULSE, 'rejected'))).toBe(r)
      expect(ok(v.pickVersion(P, r, PULSE, 't1'))).toBe(r)
      expect(ok(v.saveManual(P, r, PULSE, 'x'))).toBe(r)
      expect(ok(v.acceptRest(P, r))).toBe(r)
    }
  })

  it('discard the preview when anything changes', () => {
    const r = { ...reviewed('t2'), merge: { stage: 'preview' as const, ack: false, ok: true, snapshot: '' } }
    const outs = [v.setVerdict(P, r, 'src/api/cache.ts', 'none'), v.pickVersion(P, r, PULSE, 't1'), v.saveManual(P, r, PULSE, 'const a = 1'), v.setRisk(r)]
    for (const out of outs) expect(ok(out).merge).toMatchObject({ stage: 'none', ok: false })
  })

  it('return a file to conflict when the picked task no longer proposes it', () => {
    const picked = ok(v.pickVersion(P, sample('r1'), PULSE, 't1'))
    expect(filesOf(P, picked).find((f) => f.path === PULSE)!.state).toBe('accepted')
    const ALL = { limits: {}, ready: () => true, share: () => true }
    const withPreview = { ...picked, merge: { stage: 'preview' as const, ack: false, ok: true, snapshot: '' } }
    for (const out of [actions.retry(P, withPreview, 't1', ALL), actions.reassign(P, withPreview, 't1', 'gemini', ALL)]) {
      const r = ok(out)
      expect(r.review[PULSE]).toBeUndefined()
      expect(r.merge).toMatchObject({ stage: 'none', ok: false })
      expect(filesOf(P, r).find((x) => x.path === PULSE)?.state).not.toBe('accepted')
    }
  })

  it('a decision that changes nothing returns the room untouched', () => {
    const r = ok(v.setVerdict(P, sample('r1'), 'src/api/cache.ts', 'accepted'))
    expect(ok(v.setVerdict(P, r, 'src/api/cache.ts', 'accepted'))).toBe(r)
  })

  it('log what the person marked', () => {
    const r = ok(v.pickVersion(P, sample('r1'), PULSE, 't2'))
    expect(r.events[0].text).toMatch(/^You marked src\/api\/pulse\.ts: Accepted · using .+’s version$/)
    expect(r.events[0].tone).toBe('ok')
  })

  it('saveManual refuses empty text, conflict markers and secrets, and takes clean text', () => {
    const r = sample('r1')
    expect(why(v.saveManual(P, r, PULSE, '  '))).toBe('The combined result is empty.')
    expect(why(v.saveManual(P, r, PULSE, 'a\n<<<<<<< ours'))).toBe('Remove the conflict markers before saving.')
    expect(why(v.saveManual(P, r, PULSE, 'token=abc123456789'))).toBe('Leave keys and passwords out of names, descriptions and tasks.')
    const out = ok(v.saveManual(P, r, PULSE, 'export const a = 1'))
    expect(out.review[PULSE]).toEqual({ state: 'accepted', pick: 'manual', manual: 'export const a = 1' })
  })

  it('acceptRest accepts only unreviewed files without conflict', () => {
    const r = ok(v.acceptRest(P, sample('r1')))
    const states = Object.fromEntries(filesOf(P, r).map((f) => [f.path, f.state]))
    expect(states[PULSE]).toBe('conflict')
    expect(Object.entries(states).filter(([p]) => p !== PULSE).every(([, s]) => s === 'accepted')).toBe(true)
    expect(ok(v.acceptRest(P, r))).toBe(r)
  })
})

describe('the merge', () => {
  it('opens the preview only in the gate order', () => {
    const r1 = sample('r1')
    const incomplete = ok(v.pickVersion(P, r1, PULSE, 't2'))
    const rejected = [...filesOf(P, incomplete)].reduce((r, f) => ok(v.setVerdict(P, r, f.path, 'rejected')), incomplete)
    const rooms: [string, Room][] = [
      ['working', { ...r1, tasks: r1.tasks.map((t) => ({ ...t, st: 'working' as const })) }],
      ['empty', sample('r4')], ['conflict', r1], ['incomplete', incomplete], ['nothing', rejected], ['tests', reviewed('t1')],
    ]
    for (const [want, r] of rooms) {
      expect(gate(r)).toBe(want)
      expect(why(v.openPreview(P, r)), want).not.toBe('')
    }
    expect(ok(v.openPreview(P, ok(v.setRisk(reviewed('t1'))))).merge.stage).toBe('preview')
    expect(gate(reviewed('t2'))).toBe('ready')
    expect(ok(v.openPreview(P, reviewed('t2'))).merge.stage).toBe('preview')
  })

  it('needs the preview and the box', () => {
    const r = reviewed('t2')
    expect(why(v.startMerge(P, r, false))).not.toBe('')
    const opened = ok(v.openPreview(P, r))
    expect(why(v.startMerge(P, opened, false))).not.toBe('')
    expect(ok(v.backFromPreview(ok(v.tickConfirm(opened)))).merge).toMatchObject({ stage: 'none', ok: false })
    const m = ok(v.startMerge(P, readyPreview(), false))
    expect(m.merge).toMatchObject({ stage: 'merging', snapshot: 'pre-merge snapshot of feat/api-v2 at 8c1f2e4' })
  })

  it('finishes into merged, naming the accepted files', () => {
    const m = merged()
    expect(m.phase).toBe('merged')
    expect(m.merge.stage).toBe('done')
    expect(m.events[0].text).toMatch(/^Merged \d+ accepted files into feat\/api-v2 \(simulated\)$/)
    expect(v.finishMerge(P, m)).toBe(m)
  })

  it('keeps decisions and stage failed when the merge fails', () => {
    const r = ok(v.startMerge(P, readyPreview(), true))
    const f = v.finishMerge(P, r)
    expect(f.merge.stage).toBe('failed')
    expect(f.phase).toBe('running')
    expect(f.review).toEqual(r.review)
    expect(f.events[0].text).toBe('Merge failed: the base branch moved (simulated)')
  })

  it('names the unfinished tasks of a stopped room', () => {
    const r1 = sample('r1')
    const r = { ...r1, tasks: r1.tasks.map((t, i) => (i === 0 ? { ...t, st: 'stopped' as const } : i === 1 ? { ...t, st: 'failed' as const } : t)) }
    expect(v.unfinishedOf(r).map((t) => t.id)).toEqual(['t1', 't2'])
    expect(v.unfinishedOf(r1)).toEqual([])
  })

  it('undo restores review with decisions kept, and is refused otherwise', () => {
    const m = merged()
    const back = ok(v.undoMerge(m))
    expect([back.phase, back.merge.stage, back.review]).toEqual(['running', 'none', m.review])
    const closed = v.closeRoom(m)
    expect(closed).toMatchObject({ phase: 'merged', closed: true })
    expect(ok(v.undoMerge(closed))).toMatchObject({ phase: 'running', merge: { stage: 'none' } })
    expect(ok(v.undoMerge(closed)).closed).toBeUndefined()
    const stopped = { ...m, tasks: m.tasks.map((t, i) => (i ? t : { ...t, st: 'stopped' as const })) }
    expect(ok(v.undoMerge(stopped)).phase).toBe('stopped')
    expect(why(v.undoMerge(sample('r1')))).not.toBe('')
  })

  it('closeRoom stops open tasks and keeps a merged room merged', () => {
    const c = v.closeRoom(sample('r3'))
    expect(c).toMatchObject({ phase: 'closed', closed: true })
    expect(c.tasks.every((t) => t.st !== 'working' && t.st !== 'queued' && t.st !== 'waiting')).toBe(true)
    expect(v.closeRoom(sample('r2'))).toMatchObject({ phase: 'merged', closed: true })
  })

  it('saveSummary toggles', () => {
    const s = v.saveSummary(sample('r1'))
    expect(s.saved).toBe(true)
    expect(v.saveSummary(s).saved).toBe(false)
  })
})

describe('saved review state', () => {
  it('turns a saved merging stage into preview and rejects an unknown stage', () => {
    const data = { ...initialRooms(), rooms: [{ ...readyPreview(), merge: { ...readyPreview().merge, stage: 'merging' as const, fail: true } }] }
    const back = parseRooms(serializeRooms(data))!.rooms[0]
    expect(back.merge).toMatchObject({ stage: 'preview', ok: false, fail: true })
    const bad = JSON.parse(serializeRooms(initialRooms()))
    bad.rooms[0].merge.stage = 'sideways'
    expect(parseRooms(JSON.stringify(bad))).toBeNull()
    const closed = parseRooms(serializeRooms({ ...initialRooms(), rooms: [v.closeRoom(sample('r2'))] }))
    expect(closed?.rooms[0].closed).toBe(true)
  })
})

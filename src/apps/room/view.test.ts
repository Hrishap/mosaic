import { describe, expect, it } from 'vitest'
import { advance, makeRoom, projectsOf, run, type Gate } from '../../features/rooms/engine'
import { diffRows, taskViews } from './view'

const P = projectsOf([])
const ALL: Gate = { limits: {}, ready: () => true, share: () => true }
const room = () => makeRoom(P, 'r9', 'devpulse', 'Test', ['claude', 'codex'])

describe('task view values', () => {
  it('says which agent a queued task waits for', () => {
    const r = room()
    const tasks = r.tasks.map((t) => (t.id === 't2' ? { ...t, deps: ['t1'] } : t))
    const [first, second] = taskViews(P, { ...r, tasks })
    expect([first.stage, second.stage, second.wait]).toEqual(['Queued', 'Waiting for Claude Code', ['t1']])
  })

  it('reads "Approval required" for a waiting task', () => {
    const r = run(P, room(), { t2: 0 }, null, ALL)
    const [t] = taskViews(P, r)
    expect([t.state, t.stage, t.tone, t.need?.cat]).toEqual(['Approval required', 'Approval required', '--amb', 'run'])
  })

  it('counts the files a task has changed', () => {
    let r = room()
    for (let i = 0; i < 3; i++) r = advance(P, r, 't1', ALL).room
    const [t] = taskViews(P, r)
    expect([t.files.map((f) => f.path), t.add > 0, t.stages.map((s) => s.name)]).toEqual([['src/api/cache.ts'], true, ['Planning', 'Implementing', 'Testing', 'Reviewing changes']])
  })
})

describe('diff rows', () => {
  it('marks added and removed lines and numbers both sides', () => {
    expect(diffRows(['a', 'b', 'c'], ['a', 'c', 'd']).map((r) => [r.mark, r.a, r.b, r.text])).toEqual([['', 1, 1, 'a'], ['−', 2, null, 'b'], ['', 3, 2, 'c'], ['+', null, 3, 'd']])
    expect(diffRows(null, ['x']).map((r) => r.mark)).toEqual(['+'])
  })
})

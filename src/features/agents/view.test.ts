import { describe, expect, it } from 'vitest'
import { initialData } from './engine'
import { advance, answer, createSession, newForm } from './sessions'
import { sourceOf } from './source'
import { fileOf, focusOf, subtitleOf, totals, tree } from './view'

/** devpulse, answered once at every ask, stopped at the `npm test` request. */
const atTests = () => {
  const r = createSession(initialData(), newForm(initialData(), 'dev', 'claude', 'devpulse'), [])
  let q = r.data.sessions[0]
  for (let n = 0; n < 20 && q.req?.cat !== 'run'; n++) q = q.phase === 'waiting' ? answer(r.data, q, 'once') : advance(r.data, q)
  return q
}

describe('workspace view', () => {
  const s = atTests()
  it('tree marks added, modified and deleted paths, and the ones just read', () => {
    const mark = (p: string) => tree(s).find((f) => f.path === p)!.mark
    expect(mark('src/api/trend.ts')).toBe('A')
    expect(mark('src/api/pulse.ts')).toBe('M')
    expect(mark('src/api/legacyScore.ts')).toBe('D')
    expect(mark('package.json')).toBeNull()
    expect(tree(s).find((f) => f.path === 'tests/pulse.test.ts')!.read).toBe(true)
    expect(tree(s).at(-1)!.path).toBe('src/api/trend.ts') // added paths follow the project tree
  })
  it('the Project window says so with no session, instead of a sample project name', () => {
    expect(subtitleOf({ ...initialData(), fileView: false, file: {} }, 'project')).toBe('no session selected')
  })
  it('totals counts by kind', () => expect(totals(s)).toEqual({ added: 1, modified: 1, deleted: 1 }))
  it('fileOf picks the chosen file, else the first change', () => {
    expect(fileOf(s).path).toBe('src/api/trend.ts')
    expect(fileOf(s, 'src/api/legacyScore.ts').change!.st).toBe('D')
    const plain = fileOf(s, 'src/ui/Dashboard.tsx')
    expect(plain.change).toBeNull()
    expect(plain.lines).toHaveLength(3)
  })
  it('fileOf falls back to the first read file, then the first tree path', () => {
    expect(fileOf({ ...s, changes: [], read: ['tests/pulse.test.ts'] }).path).toBe('tests/pulse.test.ts')
    expect(fileOf({ ...s, changes: [], read: [] }).path).toBe('package.json')
  })
  it('a file without sample text says so', () => expect(sourceOf('moodmenu', 'package.json')[0]).toMatch(/^\/\/ Sample file:/))
  it('focusOf is null without the session', () => expect(focusOf({ sessions: [], focus: 's4' })).toBeNull())
})

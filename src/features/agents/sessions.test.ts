import { describe, expect, test } from 'vitest'
import { cap, initialData, parseAgents, serializeAgents, type AgentData } from './engine'
import { SCRIPTS } from './scripts'
import { advance, answer, canAllow, createSession, isLive, isOpen, newForm, stopped, unblock, validate, type Form, type Session } from './sessions'

const form = (d: AgentData, over: Partial<Form> = {}): Form => ({ ...newForm(d, 'dev', 'claude', 'devpulse'), ...over })
const start = (d: AgentData, over: Partial<Form> = {}) => {
  const r = createSession(d, form(d, over), [])
  return { d: r.data, s: r.data.sessions.find((q) => q.id === r.id)! }
}
/** Runs until the session stops moving; `reply` answers every ask. Limits are read from `d` each step. */
const run = (d: AgentData, s: Session, reply: 'deny' | 'once' | 'always' = 'once', max = 60): Session => {
  for (let n = 0; n < max && (s.phase === 'working' || s.phase === 'waiting'); n++) s = s.phase === 'waiting' ? answer(d, s, reply) : advance(d, s)
  return s
}
const last = (s: Session) => s.log[s.log.length - 1]

describe('scripted runs', () => {
  test('answering once at every ask reaches done', () => {
    const { d, s } = start(initialData())
    const q = run(d, s)
    expect(q.phase).toBe('done')
    expect(last(q)).toEqual(['Done. 6 files changed.', 'done'])
    expect(q.flags).toEqual({ tested: true, covered: true })
  })
  test('denying npm test says Not tested.', () => {
    const { d, s } = start(initialData())
    let q = s
    while (q.phase === 'working' || q.phase === 'waiting') q = q.phase === 'waiting' ? answer(d, q, q.req!.cat === 'run' ? 'deny' : 'once') : advance(d, q)
    expect(q.phase).toBe('done')
    expect(last(q)[0]).toBe('Done. 6 files changed. Not tested.')
  })
  test('always answers a later ask of the same category by itself', () => {
    const { d, s } = start(initialData(), { name: 'x' })
    // each script asks once per category, so replay the same step: the grant answers it the second time
    const q = answer(d, { ...s, phase: 'waiting', i: 4, req: { cat: 'run', setting: 'Ask' } }, 'always')
    expect(q.grants.run).toBe(true)
    const again = advance(d, { ...q, i: 4 })
    expect(again.phase).toBe('working')
    expect(again.req).toBeNull()
    expect(again.log.some(([t]) => t.includes('allowed for this session'))).toBe(true)
  })
  test('the first ask is for the second folder and only the second asks for it', () => {
    const { d, s } = start(initialData())
    let q = s
    while (q.phase === 'working') q = advance(d, q)
    expect(q.phase).toBe('waiting')
    expect(q.req).toEqual({ cat: 'folder', setting: 'Only the project folder is open' })
    expect(q.op).toBe('Waiting for your approval')
  })
  test('Read-only blocks at the first write; unblock ro finishes as a plan', () => {
    const d = initialData()
    const { s } = start(d, { profile: 'readonly', perms: { read: 'allow', edit: 'off', run: 'off', net: 'off' } })
    let q = run(d, s)
    expect(q.phase).toBe('blocked')
    expect(q.block).toBe('edit')
    expect(canAllow(d, q)).toBe(true)
    q = run(d, unblock(d, q, 'ro')!)
    expect(q.phase).toBe('done')
    expect(q.changes).toEqual([])
    expect(last(q)).toEqual(['Done. 0 files changed. Plan only: nothing was written.', 'done'])
  })
  test('reading off blocks at once', () => {
    const d = initialData()
    const { s } = start(d, { perms: { read: 'off', edit: 'allow', run: 'ask', net: 'ask' } })
    const q = advance(d, s)
    expect([q.phase, q.block, q.i]).toEqual(['blocked', 'read', 0])
    expect(unblock(d, q, 'ro')).toBeNull()
    expect(unblock(d, q, 'continue')).toBeNull()
    expect(run(d, unblock(d, q, 'allow')!).phase).toBe('done')
  })
  test('a limit set after start skips the command with no ask, and Allow is not offered for it', () => {
    let d = initialData()
    const { s } = start(d)
    d = { ...d, limits: { claude: { run: 'off' } } }
    let q = s
    const asked: string[] = []
    while (q.phase === 'working' || q.phase === 'waiting') {
      if (q.phase === 'waiting') asked.push(q.req!.cat)
      q = q.phase === 'waiting' ? answer(d, q, 'once') : advance(d, q)
    }
    expect(asked).toEqual(['folder', 'edit', 'net'])
    expect(q.log.some(([t]) => t.includes('terminal commands are off'))).toBe(true)
    expect(q.flags.tested).toBeUndefined()
    // a tightened edit limit blocks the write and cannot be allowed
    const e = { ...d, limits: { claude: { edit: 'off' as const } } }
    const b = run(e, start(e).s)
    expect([b.phase, b.block]).toEqual(['blocked', 'edit'])
    expect(canAllow(e, b)).toBe(false)
    expect(unblock(e, b, 'allow')).toBeNull()
    expect(canAllow(d, { ...b })).toBe(true)
  })
  test('a limit set while waiting is not bypassed by the answer', () => {
    const d = initialData()
    let q = start(d).s
    while (q.phase === 'working') q = advance(d, q)
    const tight = { ...d, limits: { claude: { read: 'off' as const } } }
    q = answer(tight, q, 'always')
    expect(q.grants.folder).toBeUndefined()
    expect(q.log.some(([t]) => t.includes('denied'))).toBe(true)
  })
  test('sharing off blocks with block share', () => {
    const d = initialData()
    const { s } = start(d)
    const off = { ...d, share: { ...d.share, claude: false } }
    const q = advance(off, s)
    expect([q.phase, q.block]).toEqual(['blocked', 'share'])
    expect(canAllow(off, q)).toBe(false)
    expect(unblock(off, q, 'continue')).toBeNull()
    expect(unblock(d, q, 'continue')?.phase).toBe('working')
  })
  test('answering twice, or a session that is not waiting, changes nothing', () => {
    const { d, s } = start(initialData())
    expect(answer(d, s, 'once')).toBe(s)
    let q = s
    while (q.phase === 'working') q = advance(d, q)
    const once = answer(d, q, 'once')
    expect(answer(d, once, 'once')).toBe(once)
    expect(advance(d, q)).toBe(q)
  })
  test('stopped keeps changes and clears the request', () => {
    const { d, s } = start(initialData())
    let q = s
    while (q.phase === 'working') q = advance(d, q)
    const z = stopped(q, 'Stopped by you', 'Stopped by you. Changes made so far are kept.')
    expect([z.phase, z.req, z.op, isLive(z), isOpen(z)]).toEqual(['stopped', null, 'Stopped by you', false, false])
    expect(last(z)).toEqual(['Stopped by you. Changes made so far are kept.', 'warn'])
  })
  test('effective permissions are never wider than limits', () => {
    const d = { ...initialData(), limits: { claude: { run: 'off' as const, net: 'ask' as const } } }
    const r = createSession(d, form(d, { perms: { read: 'allow', edit: 'allow', run: 'allow', net: 'allow' } }), [])
    expect(r.data.sessions[0].perms).toEqual({ read: 'allow', edit: 'allow', run: 'off', net: 'ask' })
    expect(cap(d.limits.claude, { read: 'allow', edit: 'allow', run: 'allow', net: 'allow' })).toEqual(r.data.sessions[0].perms)
  })
  test('scripts end where the sample sessions end', () => {
    expect(Object.values(SCRIPTS).map((x) => x.length)).toEqual([9, 4, 3])
  })
})

describe('starting', () => {
  test('newForm picks the preferred agent and says why', () => {
    const d = initialData()
    expect(newForm(d, 'dev')).toMatchObject({ agent: 'claude', why: 'your default agent', project: 'devpulse', dir: '~/Projects/devpulse', task: 'Add a score trend to getPulse', profile: 'developer', share: false })
    const pref = { ...d, opts: { ...d.opts, bySpace: { ...d.opts.bySpace, dev: 'gemini' as const } } }
    expect(newForm(pref, 'study', undefined, 'moodmenu')).toMatchObject({ agent: 'claude', why: 'your default agent' })
    expect(newForm(pref, 'study')).toMatchObject({ agent: 'gemini', why: 'preferred in this space' })
    expect(newForm(d, 'dev', 'codex')).toMatchObject({ agent: 'codex', why: 'chosen by you' })
    expect(newForm(d, 'dev', 'claude').why).toBe('your default agent')
  })
  test('an active mode comes before the space and the default, when its agent is ready', () => {
    const d = initialData()
    const pref = { ...d, opts: { ...d.opts, bySpace: { ...d.opts.bySpace, dev: 'claude' as const } } }
    const mode = { agent: 'gemini' as const, name: 'Developer' }
    expect(newForm(pref, 'dev', undefined, 'devpulse', mode)).toMatchObject({ agent: 'gemini', why: 'preferred in Developer mode' })
    expect(newForm(pref, 'dev', undefined, 'devpulse', { ...mode, agent: 'codex' })).toMatchObject({ agent: 'claude', why: 'preferred in this space' })
    const ready = { ...d, st: { ...d.st, codex: 'ready' as const } }
    expect(newForm(ready, 'dev', undefined, 'devpulse', { ...mode, agent: 'codex' })).toMatchObject({ agent: 'codex', why: 'preferred in Developer mode' })
  })
  test.each([
    [{ agent: 'codex' as const }, 'Codex is not connected. Connect it first.'],
    [{ dir: '~/Projects/other' }, 'That folder is not available inside DevPulse. Use ~/Projects/devpulse or a folder in it.'],
    [{ dir: '~/Projects/devpulse/../x' }, 'That folder is not available inside DevPulse. Use ~/Projects/devpulse or a folder in it.'],
    [{ dir: '~/Projects/devpulse/nope' }, 'There is no folder ~/Projects/devpulse/nope in this sample project.'],
    [{ task: '  ' }, 'Describe the first task.'],
    [{ task: 'use token=abc' }, 'Leave keys and passwords out of the name, task and note.'],
    [{ name: 'password: x' }, 'Leave keys and passwords out of the name, task and note.'],
    [{ note: 'secret=1' }, 'Leave keys and passwords out of the name, task and note.'],
  ])('refuses %j', (over, msg) => expect(validate(initialData(), form(initialData(), over))).toBe(msg))
  test('sharing off asks to turn it on unless the form says so', () => {
    const d = { ...initialData(), share: { ...initialData().share, claude: false } }
    expect(validate(d, form(d))).toBe('Turn on sending to Anthropic. The agent cannot work without it.')
    expect(validate(d, form(d, { share: true }))).toBeNull()
    expect(validate(d, form(d, { dir: '~/Projects/devpulse/src/api', share: true }))).toBeNull()
  })
  test('three open sessions is the limit; finished ones do not count', () => {
    let d = initialData()
    for (let n = 0; n < 3; n++) d = createSession(d, form(d), []).data
    expect(validate(d, form(d))).toBe('Three sessions are already open. Stop one first.')
    d = { ...d, sessions: d.sessions.map((q, n) => (n ? q : stopped(q, 'Stopped by you', 'x'))) }
    expect(validate(d, form(d))).toBeNull()
  })
  test('createSession names, logs, focuses and caps perms', () => {
    const d = initialData()
    const r = createSession(d, form(d, { task: ' Add a score trend to getPulse and then some more ', note: ' mind the tests ' }), ['pulse-api-notes.md'])
    const q = r.data.sessions[0]
    expect([r.id, r.data.seq, r.data.focus, q.name, q.phase, q.sample, q.i]).toEqual(['s4', 4, 's4', 'Add a score trend to getPuls', 'working', false, 0])
    expect(q.log.slice(-3)).toEqual([['› Add a score trend to getPulse and then some more', 'task'], ['  context you approved: pulse-api-notes.md', 'dim'], ['  your note: mind the tests', 'dim']])
    expect(q.log[0]).toEqual(['$ cd ~/Projects/devpulse', 'dim'])
    expect(r.data.used.claude).toBe('Today, 14:20')
    expect(isOpen(q)).toBe(true)
  })
  test('sample sessions: a blocked sample is not open', () => {
    const s = initialData().sessions
    expect(s.map((q) => [q.id, isLive(q), isOpen(q), q.sample])).toEqual([['s2', false, false, true], ['s1', false, false, true], ['s3', true, false, true]])
    expect(unblock(initialData(), s[2], 'continue')).toBeNull() // codex is not signed in
  })
})

describe('persistence', () => {
  test('round trip keeps sessions, focus and seq', () => {
    const { d, s } = start(initialData())
    const done = { ...d, sessions: d.sessions.map((q) => (q.id === s.id ? run(d, s) : q)) }
    expect(parseAgents(serializeAgents(done))).toEqual(done)
    expect(parseAgents(serializeAgents(done))!.seq).toBe(4)
  })
  test('working and waiting load as stopped with no request', () => {
    const { d, s } = start(initialData())
    let w = s
    while (w.phase === 'working') w = advance(d, w)
    const text = serializeAgents({ ...d, sessions: [w, { ...s, id: 's9' }, ...d.sessions.slice(1)] })
    const back = parseAgents(text)!.sessions
    expect(back.slice(0, 2).map((q) => [q.phase, q.req, q.op, last(q)[0]])).toEqual([
      ['stopped', null, 'Stopped when the desktop session ended', 'Stopped: you signed out or restarted.'],
      ['stopped', null, 'Stopped when the desktop session ended', 'Stopped: you signed out or restarted.'],
    ])
  })
  test('unknown agent or project dropped; step index clamped; bad sessions fall back', () => {
    const { d, s } = start(initialData())
    const raw = JSON.parse(serializeAgents({ ...d, sessions: [s, { ...s, id: 'a', agent: 'zzz' as never }, { ...s, id: 'b', project: 'zzz' as never }, { ...s, id: 'c', phase: 'done', i: 999 }, { ...s, id: 'e', phase: 'done', i: -4 }] }))
    const back = parseAgents(JSON.stringify(raw))!.sessions
    expect(back.map((q) => q.id)).toEqual([s.id, 'c', 'e'])
    expect(back.find((q) => q.id === 'c')!.i).toBe(SCRIPTS.devpulse.length)
    expect(back.find((q) => q.id === 'e')!.i).toBe(0)
    raw.sessions = 'nope'
    expect(parseAgents(JSON.stringify(raw))!.sessions).toEqual(initialData().sessions)
  })
  test('tampered sessions: blocked with no block, a secret name and a folder outside the project do not run', () => {
    const { d, s } = start(initialData())
    const raw = JSON.parse(serializeAgents({ ...d, sessions: [{ ...s, id: 'a', phase: 'blocked' }, { ...s, id: 'b', phase: 'done', name: 'token=abc' }, { ...s, id: 'c', phase: 'done', dir: '/etc' }] }))
    const [a, c, ...rest] = parseAgents(JSON.stringify(raw))!.sessions
    expect([a.phase, a.req]).toEqual(['stopped', null])
    expect([rest.length, c.id, c.dir]).toEqual([0, 'c', '~/Projects/devpulse']) // the secret name is dropped
  })
  test('a stored change with a bad shape is dropped', () => {
    const { d, s } = start(initialData())
    const raw = JSON.parse(serializeAgents({ ...d, sessions: [{ ...s, phase: 'done', changes: [{ path: 'a', st: 'A', add: 1, del: 0, diff: [['+', 'x']] }, { path: 3 }] as never }] }))
    expect(parseAgents(JSON.stringify(raw))!.sessions[0].changes).toHaveLength(1)
  })
})

describe('review findings', () => {
  test('a read-only continuation writes nothing even after the edit limit is lifted', () => {
    const d = initialData()
    const s = start(d).s
    const tight = { ...d, limits: { claude: { edit: 'off' as const } } }
    const ro = unblock(tight, run(tight, s), 'ro')!
    const q = run(d, ro)
    expect([q.phase, q.changes]).toEqual(['done', []])
  })
  test('a blocked session that is not a sample stops on reload', () => {
    const { d, s } = start(initialData(), { perms: { read: 'off', edit: 'allow', run: 'ask', net: 'ask' } })
    const back = parseAgents(serializeAgents({ ...d, sessions: [advance(d, s), ...d.sessions.slice(1)] }))!.sessions
    expect([back[0].id, back[0].phase, back[0].op]).toEqual(['s4', 'stopped', 'Stopped when the desktop session ended'])
    expect(back.find((q) => q.id === 's3')!.phase).toBe('blocked')
  })
  test('grants are not restored from storage', () => {
    const { d, s } = start(initialData())
    const back = parseAgents(serializeAgents({ ...d, sessions: [{ ...s, grants: { run: true, edit: true } }] }))!.sessions
    expect(back[0].grants).toEqual({})
  })
  test('consent given on the form turns sharing on', () => {
    const d = { ...initialData(), share: { ...initialData().share, claude: false } }
    const r = start(d, { share: true })
    expect(r.d.share.claude).toBe(true)
    expect(advance(r.d, r.s).phase).toBe('working')
    expect(start(d).d.share.claude).toBe(false)
  })
  test('the keep trim never drops an open session', () => {
    let d = initialData()
    d = { ...d, opts: { ...d.opts, keep: 5 } }
    d = createSession(d, form(d, { name: 'old and open' }), []).data
    for (let n = 0; n < 6; n++) {
      d = createSession(d, form(d), []).data
      d = { ...d, sessions: d.sessions.map((q, i) => (i ? q : stopped(q, 'Stopped by you', 'x'))) }
    }
    expect(d.sessions).toHaveLength(5)
    expect(d.sessions.map((q) => q.id)).toEqual(['s10', 's9', 's8', 's7', 's4'])
  })
  test('a read limit set while a command waits denies it', () => {
    const d = initialData()
    let q = start(d).s
    while (q.req?.cat !== 'run') q = q.phase === 'waiting' ? answer(d, q, 'once') : advance(d, q)
    q = answer({ ...d, limits: { claude: { read: 'off' } } }, q, 'once')
    expect(q.flags.tested).toBe(false)
  })
})

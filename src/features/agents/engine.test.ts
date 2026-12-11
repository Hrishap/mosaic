import { describe, expect, test } from 'vitest'
import { addCustom, agentName, cap, cycleLimit, disconnect, initialData, looksSecret, parseAgents, removeCustom, serializeAgents, setDefault, setStatus, type Perms } from './engine'

test('starting state', () => {
  const d = initialData()
  expect(d.st).toEqual({ claude: 'ready', gemini: 'ready', codex: 'signedout', custom: 'missing', agy: 'missing' })
  expect(d.def).toBe('claude')
  expect(d.share).toEqual({ claude: true, gemini: true, codex: false, custom: false, agy: false })
  expect(d.sessions.map((s) => [s.name, s.agent, s.phase])).toEqual([['Menu scoring tests', 'gemini', 'done'], ['Timeline ordering', 'claude', 'stopped'], ['Review API v2', 'codex', 'blocked']])
})
test('limits only narrow', () => {
  const p: Perms = { read: 'allow', edit: 'off', run: 'ask', net: 'off' }
  expect(cap({ edit: 'allow', run: 'off', net: 'allow' }, p)).toEqual({ read: 'allow', edit: 'off', run: 'off', net: 'off' })
  expect(cap(undefined, p)).toEqual(p)
})
test.each(['my-agent --api_key=abc', 'run TOKEN=1', 'password: hunter2', 'x secret=y', 'a sk-abcdefghijklmnopqrstuvwx', 'ghp_abcdefghijklmnopqrstuvwxyz0123456789', 'x --api-key abc123', 'x --token abc123', 'x --password abc123', 'x --secret abc123', 'x --client-secret abc123', 'AWS_SECRET_ACCESS_KEY=abc'])('refuses a secret: %s', (s) => expect(looksSecret(s)).toBe(true))
test.each(['my-agent --workspace .', 'Add a score trend to getPulse', 'tokenizer tests', 'refresh the token flow'])('allows: %s', (s) => expect(looksSecret(s)).toBe(false))
test('custom program needs both fields and no secret', () => {
  const d = initialData()
  expect(addCustom(d)).toEqual({ error: 'Give the agent a name and the command that starts it.' })
  expect(addCustom({ ...d, custom: { name: 'x', cmd: 'x --token=1' } })).toEqual({ error: 'Leave keys and passwords out of the name and command.' })
  expect(addCustom({ ...d, custom: { name: 'x', cmd: 'x' } })).toMatchObject({ data: { st: { custom: 'signedout' } } })
})
test('disconnect turns sharing off', () => {
  const d = disconnect(initialData(), 'claude', 'signedout')
  expect([d.st.claude, d.share.claude]).toEqual(['signedout', false])
})
test('stored data is validated', () => {
  expect(parseAgents('nope')).toBeNull()
  expect(parseAgents(JSON.stringify({ v: 2 }))).toBeNull()
  const bad = JSON.parse(serializeAgents(initialData()))
  bad.def = 'agy'; bad.st.codex = 'signingin'; bad.st.gemini = 'banana'; bad.limits = { claude: { run: 'always' } }; bad.custom = { name: 'x', cmd: 'x token=1' }
  const d = parseAgents(JSON.stringify(bad))!
  expect(d.def).toBe('claude'); expect(d.st.codex).toBe('signedout'); expect(d.st.gemini).toBe('ready')
  expect(d.limits.claude?.run).toBeUndefined(); expect(d.custom).toEqual({ name: '', cmd: '' })
})
describe('rules the brief states without a test', () => {
  test('limits cycle; read and edit have no ask', () => {
    let d = initialData()
    const run = []
    const edit = []
    for (let i = 0; i < 3; i++) {
      d = cycleLimit(cycleLimit(d, 'claude', 'run'), 'claude', 'edit')
      run.push(d.limits.claude?.run)
      edit.push(d.limits.claude?.edit)
    }
    expect(run).toEqual(['ask', 'off', 'allow'])
    expect(edit).toEqual(['off', 'allow', 'off'])
  })
  test('names, default and removing the custom program', () => {
    const d = setStatus({ ...initialData(), custom: { name: '  Mine ', cmd: 'mine' } }, 'custom', 'ready')
    expect([agentName(d, 'custom'), agentName(initialData(), 'custom'), agentName(d, 'codex')]).toEqual(['Mine', 'Custom Agent', 'Codex'])
    expect(agentName(setStatus(d, 'custom', 'missing'), 'custom')).toBe('Custom Agent') // typed but not added
    expect(setDefault(d, 'agy')).toBe(d)
    const gone = removeCustom(setDefault(d, 'custom'))
    expect([gone.def, gone.st.custom, gone.custom]).toEqual(['claude', 'missing', { name: '', cmd: '' }])
  })
  test('a secret typed but not added is never written out', () => {
    expect(serializeAgents({ ...initialData(), custom: { name: 'x', cmd: 'x token=1' } })).not.toContain('token=1')
  })
  test('a space cannot be given the agent that is not simulated', () => {
    const bad = JSON.parse(serializeAgents(initialData()))
    bad.opts.bySpace = { dev: 'agy', study: 'gemini', reel: '' }
    expect(parseAgents(JSON.stringify(bad))?.opts.bySpace).toEqual({ dev: '', study: 'gemini', reel: '' })
  })
  test('what is saved comes back; sessions are saved too', () => {
    const d = cycleLimit(setDefault(initialData(), 'gemini'), 'gemini', 'net')
    expect(parseAgents(serializeAgents(d))).toEqual(d)
    expect(JSON.parse(serializeAgents(d)).sessions).toHaveLength(3)
  })
})

test('a program that is not added is no workspace preference', () => {
  const d = initialData()
  d.opts = { ...d.opts, bySpace: { dev: 'custom', study: 'gemini', reel: '' } }
  const kept = { dev: '', study: 'gemini', reel: '' }
  expect(removeCustom(d).opts.bySpace).toEqual(kept)
  expect(parseAgents(serializeAgents(d))!.opts.bySpace).toEqual(kept)
})

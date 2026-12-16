import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createManualScheduler } from '../../sim/scheduler'
import { activeApp } from '../../shell/engine'
import { initialShell } from '../../shell/scenes'
import { swapScheduler, useShell } from '../../store/shell'
import { useHistory } from '../history/store'
import { useNotify } from '../notify/store'
import { useSession } from '../session/store'
import { createAgentStore, useAgents } from './store'

const KEY = 'mosaic.agents.v1'
const memory = () => {
  const data = new Map<string, string>()
  return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) }
}
const initialHistory = useHistory.getState()
const entry = () => useHistory.getState().entries[0]
const grantNote = () => useNotify.getState().list.find((n) => n.dest.app === 'hub' && n.dest.sheet === 'grant')!

let sched: ReturnType<typeof createManualScheduler>
let storage: ReturnType<typeof memory>
let at: { visiting: boolean; onDesktop: boolean }
let s: ReturnType<typeof createAgentStore>
const make = () => createAgentStore(sched, storage, { visiting: () => at.visiting, onDesktop: () => at.onDesktop })

beforeEach(() => {
  sched = createManualScheduler()
  swapScheduler(sched)
  storage = memory()
  at = { visiting: false, onDesktop: true }
  s = make()
  useHistory.setState(initialHistory, true)
  useNotify.getState().reset()
  useShell.getState().applyScene(initialShell())
})

describe('connecting', () => {
  it('connect waits on the provider; failure and cancel go back', () => {
    s.getState().connect('codex')
    expect(s.getState().st.codex).toBe('signingin')
    expect(useShell.getState().toast).toMatchObject({ title: 'Continue with OpenAI', tone: 'amb' })
    s.getState().connectFailed('codex')
    expect(s.getState().st.codex).toBe('failed')
    s.getState().cancelConnect('codex')
    expect(s.getState().st.codex).toBe('signedout')
  })
  it('signing in an agent that may not share asks for access, and no means no', () => {
    s.getState().signedIn('codex')
    expect(entry()).toMatchObject({ cat: 'Agent', title: 'Connected Codex', detail: 'Signed in with OpenAI', can: false })
    expect(s.getState().sheet).toEqual({ kind: 'grant', agent: 'codex' })
    s.getState().answer('no')
    expect(s.getState().share.codex).toBe(false)
    expect(s.getState().st.codex).toBe('ready')
    expect(s.getState().sheet).toBeNull()
    expect(entry().title).toBe('Declined workspace access for Codex')
    expect(grantNote().resolved).toBeUndefined() // the sample note names Claude Code
  })
  it('an agent that may already share is not asked again', () => {
    s.getState().signedIn('claude')
    expect(s.getState().sheet).toBeNull()
    s.getState().ask({ kind: 'grant', agent: 'codex' }); s.getState().signedIn('claude')
    expect(s.getState().sheet).toEqual({ kind: 'grant', agent: 'codex' }) // another question stays open
  })
  it('allowing Claude resolves the sample access note; later answers nothing', () => {
    s.getState().ask({ kind: 'grant', agent: 'claude' }); s.getState().answer('later')
    expect(s.getState().sheet).toBeNull()
    expect(grantNote().resolved).toBeUndefined()
    s.getState().ask({ kind: 'grant', agent: 'claude' }); s.getState().answer('yes')
    expect(grantNote().resolved).toBe('Allowed')
    expect(entry()).toMatchObject({ title: 'Granted workspace access for Claude Code' })
  })
  it('the grant entry says what access there was before', () => {
    const access = 'Project read, edits inside the project, sharing with Anthropic'
    s.getState().ask({ kind: 'grant', agent: 'claude' }); s.getState().answer('no')
    expect(entry()).toMatchObject({ before: access, after: 'No access' })
    s.getState().ask({ kind: 'grant', agent: 'claude' }); s.getState().answer('yes')
    expect(entry()).toMatchObject({ before: 'No access', after: access })
  })
  it('idle ends a waiting sign-in', () => {
    s.getState().connect('codex'); s.getState().idle()
    expect(s.getState().st.codex).toBe('signedout')
  })
  it('disconnect stops sharing and drops its open sheet; forget returns to not installed', () => {
    s.getState().ask({ kind: 'grant', agent: 'claude' })
    s.getState().disconnect('claude')
    expect(s.getState()).toMatchObject({ sheet: null, st: { claude: 'signedout' }, share: { claude: false } })
    expect(entry().title).toBe('Disconnected Claude Code')
    s.getState().forget('claude')
    expect(s.getState().st.claude).toBe('missing')
  })
})

describe('sheets', () => {
  it('nothing is answered away from the desktop', () => {
    at.onDesktop = false
    s.getState().ask({ kind: 'install', agent: 'claude' }); s.getState().answer('yes')
    expect(s.getState().st.claude).toBe('ready')
    expect(s.getState().sheet).not.toBeNull()
  })
  it('an approved install ends signed out; locate is immediate', () => {
    s.getState().ask({ kind: 'install', agent: 'custom' }); s.getState().answer('yes')
    sched.step(2600)
    expect(s.getState().st.custom).toBe('signedout')
    expect(entry().title).toBe('Installed Custom Agent')
    s.getState().ask({ kind: 'locate', agent: 'agy' }); s.getState().answer('yes')
    expect(s.getState().st.agy).toBe('signedout')
  })
  it('a repeated install restarts the one timer', () => {
    const install = () => { s.getState().ask({ kind: 'install', agent: 'custom' }); s.getState().answer('yes') }
    const before = useHistory.getState().entries.length
    install(); sched.step(1000); install(); sched.step(1600)
    expect(s.getState().st.custom).toBe('installing')
    sched.step(1000)
    expect(s.getState().st.custom).toBe('signedout')
    expect(useHistory.getState().entries).toHaveLength(before + 1)
  })
  it.each(['reset', 'forget', 'load', 'idle'] as const)('a cancelled install never comes back (%s)', (how) => {
    s.getState().ask({ kind: 'install', agent: 'custom' }); s.getState().answer('yes')
    expect(s.getState().st.custom).toBe('installing')
    if (how === 'reset') s.getState().reset()
    if (how === 'forget') s.getState().forget('custom')
    if (how === 'load') s.getState().load(null)
    if (how === 'idle') s.getState().idle()
    sched.step(5000)
    expect(s.getState().st.custom).toBe('missing')
  })
})

describe('custom program and preferences', () => {
  it('a secret in the command is refused and never stored', () => {
    s.getState().setCustom({ name: 'x', cmd: 'x token=1' }); s.getState().addCustom()
    expect(s.getState().error).not.toBe('')
    expect(s.getState().st.custom).toBe('missing')
    expect(storage.data.get(KEY)).not.toContain('token=1')
    s.getState().setCustom({ cmd: 'x --serve' }); s.getState().addCustom()
    expect(s.getState()).toMatchObject({ error: '', st: { custom: 'signedout' } })
    s.getState().makeDefault('custom'); s.getState().removeCustom()
    expect(s.getState()).toMatchObject({ def: 'claude', st: { custom: 'missing' }, custom: { name: '', cmd: '' } })
  })
  it('preferences apply only when saved, and leaving drops them', () => {
    s.getState().edit({ def: 'gemini', keep: 25 })
    expect(s.getState().def).toBe('claude')
    s.getState().show('home')
    expect(s.getState().draft).toBeNull()
    s.getState().edit({ def: 'gemini', keep: 25 }); s.getState().savePrefs()
    expect(s.getState()).toMatchObject({ def: 'gemini', draft: null, saved: true, opts: { keep: 25 } })
    expect(s.getState().opts).not.toHaveProperty('def')
  })
  it('openHub opens the window on the asked page', () => {
    const opened: string[] = []
    const { open } = useShell.getState()
    useShell.setState({ open: (app) => void opened.push(app) }) // the hub window itself is not registered yet
    s.getState().openHub('detail', 'codex')
    useShell.setState({ open })
    expect(s.getState()).toMatchObject({ page: 'detail', detail: 'codex' })
    expect(opened).toEqual(['hub'])
  })
})

describe('what is kept', () => {
  it('a scene and a visit write nothing', () => {
    s.getState().load('hub'); s.getState().makeDefault('gemini')
    expect(storage.getItem(KEY)).toBeNull()
    s.getState().load(null); at.visiting = true; s.getState().makeDefault('gemini')
    expect(storage.getItem(KEY)).toBeNull()
  })
  it('what a visit changes is gone when it ends', () => {
    s.getState().makeDefault('gemini')
    at.visiting = true; s.getState().visit()
    expect(s.getState().def).toBe('claude')
    s.getState().signedIn('codex'); s.getState().answer('yes'); s.getState().reset()
    s.getState().leave(); at.visiting = false
    expect(s.getState()).toMatchObject({ def: 'gemini', st: { codex: 'signedout' }, share: { codex: false }, sheet: null })
    expect(JSON.parse(storage.data.get(KEY)!).def).toBe('gemini')
  })
  it('limits and default persist, view state does not', () => {
    s.getState().cycleLimit('claude', 'run'); s.getState().toggleShare('gemini'); s.getState().makeDefault('gemini')
    s.getState().show('prefs'); s.getState().ask({ kind: 'grant', agent: 'claude' })
    const next = make()
    expect(next.getState()).toMatchObject({ def: 'gemini', limits: { claude: { run: 'ask' } }, share: { gemini: false }, page: 'home', sheet: null })
  })
  it('each scene has its page', () => {
    const view = (scene: string | null) => { s.getState().load(scene); return [s.getState().page, s.getState().detail] }
    expect(view('agentadd')[0]).toBe('add')
    expect(view('agentconnect')).toEqual(['detail', 'codex'])
    expect(view('agentprefs')[0]).toBe('prefs')
    expect(view('agentrooms')[0]).toBe('rooms')
    expect(view('hub')[0]).toBe('home')
    expect(view(null)[0]).toBe('home')
  })
  it('the session visits and leaves the app store', () => {
    useAgents.getState().reset()
    useAgents.getState().makeDefault('gemini')
    useSession.getState().guest()
    expect(useAgents.getState().def).toBe('claude')
    useSession.getState().signOut('login')
    expect(useAgents.getState().def).toBe('gemini')
    useSession.getState().reset()
  })
})

describe('recent history', () => {
  it('Clear finished keeps sessions that still need something', () => {
    s.getState().clearFinished()
    expect(s.getState().sessions.map((q) => q.phase)).toEqual(['blocked'])
  })
})

describe('sessions', () => {
  const g = () => s.getState()
  const get = (id = 's4') => g().sessions.find((q) => q.id === id)!
  const asks = () => useNotify.getState().list.filter((n) => n.dest.session && n.type === 'approval')
  const open = () => asks().filter((n) => !n.resolved)
  const begin = (patch = {}) => { g().newSession('claude', 'moodmenu'); g().setForm(patch); g().start([]) }
  const toAsk = () => { begin(); sched.step(3 * 2400) } // moodmenu: read, write, ask to run
  const review = () => { toAsk(); g().review('s4') }
  /** Nothing is left to fire and nothing is left to answer. */
  const quiet = () => {
    const before = JSON.stringify(g().sessions)
    sched.step(60_000)
    expect(JSON.stringify(g().sessions)).toBe(before)
    expect(open()).toEqual([])
  }

  const realOpen = useShell.getState().open
  beforeEach(() => useShell.setState({ open: () => {} }))
  afterEach(() => useShell.setState({ open: realOpen }))

  it('Antigravity CLI gets no session form', () => {
    g().newSession('agy')
    expect(g()).toMatchObject({ page: 'home', form: null })
    expect(useShell.getState().toast).toMatchObject({ title: 'Not simulated', tone: 'amb' })
  })

  it('the form follows the project and profile', () => {
    g().newSession()
    expect(g()).toMatchObject({ page: 'launch', formError: '', form: { agent: 'claude', project: 'devpulse' } })
    g().setForm({ context: ['a'] }); g().setForm({ project: 'moodmenu' })
    expect(g().form).toMatchObject({ dir: '~/Projects/moodmenu', task: 'Write tests for menu scoring', context: [] })
    g().setForm({ task: 'mine' }); g().setForm({ project: 'parallel' })
    expect(g().form!.task).toBe('mine')
    g().setForm({ profile: 'readonly' })
    expect(g().form!.perms).toMatchObject({ edit: 'off', run: 'off' })
    g().setForm({ perms: { ...g().form!.perms, run: 'ask' } })
    expect(g().form!.profile).toBe('custom')
    g().setForm({ share: true }); g().setForm({ agent: 'gemini' })
    expect(g().form).toMatchObject({ why: 'chosen by you', share: false })
  })
  it('a refused form starts nothing', () => {
    begin({ task: '' })
    expect(g().formError).toBe('Describe the first task.')
    expect(g().sessions).toHaveLength(3)
  })
  it('start runs one step per 2400 ms and records it', () => {
    begin()
    expect(get()).toMatchObject({ phase: 'working', i: 0 })
    expect(g()).toMatchObject({ page: 'sessions', picked: 's4', form: null })
    expect(entry()).toMatchObject({ title: 'Started a Claude Code session', detail: 'Write tests for menu scoring · MoodMenu · Developer', before: 'No session', after: 'Session running (simulated)', can: false })
    sched.step(2399); expect(get().i).toBe(0)
    sched.step(1); expect(get().i).toBe(1)
    sched.step(2400); expect(get().i).toBe(2)
  })
  it('turning sharing on from the form is in History', () => {
    g().signedIn('codex'); g().answer('no')
    g().newSession('codex'); g().setForm({ share: true }); g().start([])
    expect(g().share.codex).toBe(true)
    expect(useHistory.getState().entries[1]).toMatchObject({ title: 'Turned on sharing for Codex', before: 'Sharing off', after: 'Sharing with OpenAI', can: false })
  })
  it('a waiting session does not move and notifies once', () => {
    toAsk()
    expect(get()).toMatchObject({ phase: 'waiting' })
    sched.step(60_000)
    expect(get()).toMatchObject({ phase: 'waiting', i: 2 })
    expect(open()).toHaveLength(1)
    expect(open()[0]).toMatchObject({ title: 'Claude Code is waiting for your approval', body: 'It asks to run a command: npm test', action: 'Review request', dest: { app: 'agent', session: 's4' } })
  })
  it('with asking switched off it waits without a notification', () => {
    g().edit({ ask: false }); g().savePrefs(); toAsk()
    expect(get().phase).toBe('waiting')
    expect(asks()).toEqual([])
  })
  it('review opens the sheet only for a waiting session', () => {
    begin(); g().review('s4'); expect(g().sheet).toBeNull()
    sched.step(3 * 2400); g().review('s4')
    expect(g().sheet).toEqual({ kind: 'session', agent: 'claude', sid: 's4' })
    g().answer('yes') // the other sheet's answer never touches it
    expect(g()).toMatchObject({ st: { claude: 'ready' }, sheet: { kind: 'session' } })
    expect(get().phase).toBe('waiting')
  })
  it('allow once resolves, records and continues', () => {
    review(); g().decide('once')
    expect(g().sheet).toBeNull()
    expect(open()).toEqual([])
    expect(asks()[0].resolved).toBe('Allowed once')
    expect(entry()).toMatchObject({ title: 'Allowed once: npm test', detail: 'Claude Code · Write tests for menu scoring', before: 'Session paused', after: 'Allowed once', can: false })
    sched.step(2 * 2400)
    expect(get()).toMatchObject({ phase: 'done' })
    expect(entry()).toMatchObject({ title: 'Claude Code finished a session', after: '3 files changed (simulated)' })
    expect(useNotify.getState().list[0]).toMatchObject({ type: 'task', action: 'View summary', dest: { app: 'agent', session: 's4' } })
  })
  it.each([['deny', 'Denied'], ['always', 'Allowed for this session']] as const)('%s is recorded as such', (v, word) => {
    review(); g().decide(v)
    expect(entry().title).toBe(`${word}: npm test`)
    expect(asks()[0].resolved).toBe(word)
  })
  it.each(['once', 'always'] as const)('an Allow a limit turned down is recorded as denied (%s)', (v) => {
    review(); g().cycleLimit('claude', 'run'); g().cycleLimit('claude', 'run') // off
    g().decide(v)
    expect(entry()).toMatchObject({ title: 'Denied: npm test', after: 'Denied', why: 'A limit or the sharing setting now forbids it, so it was not done.' })
    expect(asks()[0].resolved).toBe('Denied')
    expect(get().grants).toEqual({})
  })
  it('later, being away, or a request that is gone change nothing', () => {
    review()
    const kept = get(), n = useHistory.getState().entries.length
    at.onDesktop = false; g().decide('once')
    expect(get()).toBe(kept)
    at.onDesktop = true; g().decide('later')
    expect(g().sheet).toBeNull()
    expect(get()).toBe(kept)
    expect(open()).toHaveLength(1)
    expect(useHistory.getState().entries).toHaveLength(n)
    g().review('s4'); g().decide('once')
    const answered = get(), m = useHistory.getState().entries.length
    s.setState({ sheet: { kind: 'session', agent: 'claude', sid: 's4' } }); g().decide('once')
    expect(get()).toBe(answered)
    expect(g().sheet).toBeNull()
    expect(useHistory.getState().entries).toHaveLength(m)
  })
  it('stop ends it, resolves the request and records it', () => {
    review(); g().stopSession('s4')
    expect(get()).toMatchObject({ phase: 'stopped', op: 'Stopped by you' })
    expect(get().log.at(-1)![0]).toBe('Stopped by you. Changes made so far are kept.')
    expect(get().activity[0][1]).toBe('You stopped the session')
    expect(g().sheet).toBeNull()
    expect(asks()[0].resolved).toBe('Stopped')
    expect(entry()).toMatchObject({ title: 'Stopped a Claude Code session', after: 'Session ended' })
    quiet()
  })
  it('a stop notifies only if asked to', () => {
    g().edit({ stop: true }); g().savePrefs(); begin(); g().stopSession('s4')
    expect(useNotify.getState().list[0]).toMatchObject({ title: 'Claude Code session stopped', dest: { app: 'agent', session: 's4' } })
  })
  it.each(['disconnect', 'forget'] as const)('%s stops that agent’s sessions', (how) => {
    toAsk(); g()[how]('claude')
    expect(get().phase).toBe('stopped')
    quiet()
  })
  it('removing the custom program stops its sessions', () => {
    g().setCustom({ name: 'x', cmd: 'x --serve' }); g().addCustom(); g().signedIn('custom'); g().answer('yes')
    g().newSession('custom'); g().start([]); g().removeCustom()
    expect(get().phase).toBe('stopped')
    quiet()
  })
  it.each(['idle', 'visit'] as const)('%s leaves nothing running or answerable', (how) => {
    toAsk(); begin()
    g()[how]()
    if (how === 'idle') expect([get().phase, get('s5').phase]).toEqual(['stopped', 'stopped'])
    quiet()
  })
  it('allowing a blocked session on is one History entry', () => {
    g().edit({ profile: 'readonly' }); g().savePrefs(); begin(); sched.step(2 * 2400)
    const n = useHistory.getState().entries.length
    g().unblockSession('s4', 'allow')
    expect(useHistory.getState().entries).toHaveLength(n + 1)
    expect(entry()).toMatchObject({ cat: 'Agent', title: 'Allowed editing for this session', detail: 'Claude Code · Write tests for menu scoring', before: 'Session blocked', after: 'Allowed for this session', can: false })
  })
  it('sign out stops a session that is blocked, but not a sample one', () => {
    g().cycleLimit('claude', 'edit'); begin(); sched.step(2 * 2400)
    expect(get().phase).toBe('blocked')
    g().idle()
    expect(get().phase).toBe('stopped')
    expect(get('s3').phase).toBe('blocked')
  })
  it('reset drops the sessions and their notifications', () => {
    toAsk(); g().reset()
    expect(g().sessions).toHaveLength(3)
    expect(useNotify.getState().list.filter((n) => n.dest.session)).toEqual([])
    quiet()
  })
  it('a reload comes back stopped with nothing to answer', () => {
    toAsk()
    const next = make()
    next.getState().load(null)
    expect(next.getState().sessions[0].phase).toBe('stopped')
    expect(asks()[0].resolved).toBe('Stopped')
  })
  it('a named scene leaves stored requests alone', () => {
    toAsk()
    make().getState().load('hub')
    expect(open()).toHaveLength(1)
  })
  it('a visit’s sessions are never saved and leaving restores the person’s', () => {
    begin()
    const kept = storage.data.get(KEY)
    g().idle(); const stoppedData = storage.data.get(KEY)
    at.visiting = true; g().visit(); begin(); sched.step(60_000)
    expect(storage.data.get(KEY)).toBe(stoppedData)
    g().leave(); at.visiting = false
    expect(stoppedData).not.toBe(kept)
    expect(g().sessions.map((q) => q.id)).toEqual(['s4', 's2', 's1', 's3'])
    expect(get().phase).toBe('stopped')
  })
  it('clearFinished keeps live sessions; remove refuses them', () => {
    begin(); g().removeSession('s4'); expect(get()).toBeDefined()
    g().clearFinished()
    expect(g().sessions.map((q) => q.id)).toEqual(['s4', 's3'])
    g().stopSession('s4'); g().pick('s4'); g().focusSession('s4'); g().removeSession('s4')
    expect(g()).toMatchObject({ picked: null, focus: null })
    expect(g().sessions.map((q) => q.id)).toEqual(['s3'])
  })
  it('keep trims the oldest finished sessions, never a live one', () => {
    g().edit({ keep: 5 }); g().savePrefs()
    begin()
    for (let n = 0; n < 5; n++) { begin(); g().stopSession(g().picked!) }
    expect(g().sessions).toHaveLength(5)
    expect(get().phase).toBe('working')
  })
  it('a blocked session goes on only the allowed way', () => {
    g().cycleLimit('claude', 'edit'); begin(); sched.step(2 * 2400)
    g().unblockSession('s4', 'allow') // the limit forbids it
    expect(get().phase).toBe('blocked')
    g().unblockSession('s4', 'ro')
    expect(get()).toMatchObject({ phase: 'working', ro: true })
    sched.step(2400); expect(get().i).toBe(2)
  })
  it('an unblocked sample counts as open, and needs a free place', () => {
    g().signedIn('codex'); g().answer('yes')
    begin(); begin(); begin()
    g().unblockSession('s3', 'continue')
    expect(get('s3').phase).toBe('blocked')
    g().stopSession('s4'); g().unblockSession('s3', 'continue')
    expect(get('s3')).toMatchObject({ phase: 'working', sample: false })
  })
  it('an instruction is noted; a secret is refused and not stored', () => {
    begin(); g().instruct('s4', 'use token=abc123')
    expect(storage.data.get(KEY)).not.toContain('abc123')
    expect(useShell.getState().toast).toMatchObject({ tone: 'amb' })
    g().instruct('s4', '  keep it small  ')
    expect(get().log.map((l) => l[0])).toContain('› keep it small')
    expect(get().activity[0][1]).toBe('You added an instruction')
  })
  it('the sessions scene is still until the person acts', () => {
    g().load('agentsessions')
    expect(g()).toMatchObject({ page: 'sessions', picked: 's4', focus: 's4', st: { codex: 'ready' }, share: { codex: true } })
    expect(g().sessions.map((q) => q.id)).toEqual(['s4', 's5', 's2', 's1', 's3'])
    expect(get()).toMatchObject({ name: 'Score trend', phase: 'waiting', agent: 'claude' })
    expect(get('s5')).toMatchObject({ name: 'Scoring review', phase: 'working', i: 2, agent: 'codex' })
    sched.step(60_000)
    expect(get('s5').i).toBe(2)
    g().focusSession('s5'); sched.step(2400)
    expect(get('s5').i).toBe(2) // step 3 asks to run the tests
    expect(get('s5').phase).toBe('waiting')
    expect(storage.getItem(KEY)).toBeNull()
  })
  it('the launch scene has its form', () => {
    g().load('agentlaunch')
    expect(g()).toMatchObject({ page: 'launch', form: { agent: 'claude', project: 'devpulse' } })
  })
})

describe('workspace view', () => {
  it('showFile keeps one file per session and opens Code; ownEditor goes back', () => {
    s.getState().showFile('package.json')
    expect(s.getState().fileView).toBe(false) // no session focused
    s.getState().focusSession('s2')
    s.getState().showFile('src/menu/score.ts')
    expect(s.getState().file).toEqual({ s2: 'src/menu/score.ts' })
    expect(s.getState().fileView).toBe(true)
    expect(useShell.getState().sets[useShell.getState().current].some((w) => w.app === 'code' && !w.min)).toBe(true)
    s.getState().ownEditor()
    expect(s.getState().fileView).toBe(false)
  })
  it('pickChange sets the open diff and leaves the Session manager pick alone', () => {
    s.getState().pick('s2')
    s.getState().pickChange('a.ts')
    expect(s.getState().openChange).toBe('a.ts')
    s.getState().pickChange('a.ts')
    expect(s.getState().openChange).toBe('a.ts')
    expect(s.getState().picked).toBe('s2')
  })
})

describe('the workspace', () => {
  const shell = () => useShell.getState()
  const wins = () => shell().sets[shell().current]
  const win = (app: string) => wins().find((w) => w.app === app)
  const run = (project: 'devpulse' | 'moodmenu' = 'devpulse') => {
    s.getState().newSession('claude', project)
    s.getState().setForm({ share: true })
    s.getState().start([])
    return s.getState().focus!
  }

  it('with layout off, opening a session opens only the terminal', () => {
    s.setState({ opts: { ...s.getState().opts, layout: false } })
    run()
    expect(win('agent')).toBeDefined()
    expect(win('project')).toBeUndefined()
    expect(s.getState().fileView).toBe(true)
  })
  it('arranges once: a second call leaves a moved window where the person put it', () => {
    const id = run()
    expect(win('agent')).toMatchObject({ x: 248, y: 16, w: 660, h: 596 })
    expect(win('hub')?.min).toBe(true)
    shell().nudge('agent', 16, 0)
    s.getState().openSession(id)
    expect(win('agent')?.x).toBe(264)
  })
  it('for another project, a Browser that was not open starts minimised', () => {
    useShell.setState({ sets: { ...shell().sets, dev: [] } })
    run('moodmenu')
    expect(win('web')?.min).toBe(true)
  })
  it('arranging on request does what opening does: Browser and Hub out of the way, session file shown', () => {
    useShell.setState({ sets: { ...shell().sets, dev: [] } })
    s.setState({ opts: { ...s.getState().opts, layout: false } })
    const id = run('moodmenu')
    s.getState().ownEditor()
    shell().open('hub')
    s.getState().arrange(id)
    expect([win('web')?.min, win('hub')?.min, win('project')?.min, s.getState().fileView]).toEqual([true, true, false, true])
  })
  it('raises the window asked for after arranging', () => {
    const id = run()
    s.getState().openSession(id, false, 'git')
    expect(activeApp(wins())).toBe('git')
  })
})

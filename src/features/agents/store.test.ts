import { beforeEach, describe, expect, it } from 'vitest'
import { createManualScheduler } from '../../sim/scheduler'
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

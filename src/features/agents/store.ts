import { create } from 'zustand'
import type { Scheduler } from '../../sim/scheduler'
import { appScheduler, useShell } from '../../store/shell'
import { useModes } from '../modes/store'
import { useHistory } from '../history/store'
import { useNotify } from '../notify/store'
import { useSession } from '../session/store'
import * as engine from './engine'
import { blindWhile } from '../../shell/apps'
import { agentName, initialData, parseAgents, serializeAgents, setStatus, type AgentData, type AgentId, type Opts, type PermKey } from './engine'
import { AGENTS, PROFILES } from './fixtures'
import { PROJECTS, SCRIPTS } from './scripts'
import { advance, allows, answer, createSession, isLive, isOpen, newForm, said, stopped, unblock, validate, type Form, type Phase, type ProjectId, type Session } from './sessions'
import { focusOf } from './view'

const KEY = 'mosaic.agents.v1'
const INSTALL_MS = 2600
const STEP_MS = 2400
type Storage_ = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export type Page = 'home' | 'add' | 'detail' | 'prefs' | 'rooms' | 'sessions' | 'launch'
export type AgentSheet = { kind: 'grant' | 'install' | 'locate'; agent: AgentId } | { kind: 'session'; agent: AgentId; sid: string }
export type Draft = Opts & { def: AgentId; byMode?: Record<string, AgentId | ''> }
type View = { page: Page; detail: AgentId; sheet: AgentSheet | null; draft: Draft | null; saved: boolean; error: string; form: Form | null; formError: string; filter: 'all' | Phase; picked: string | null; file: Record<string, string>; fileView: boolean; openChange: string }
export type AgentState = AgentData & View & { persist: boolean }
type Actions = {
  load(scene: string | null): void
  show(page: Page, detail?: AgentId): void
  openHub(page?: Page, detail?: AgentId): void
  connect(id: AgentId): void
  signedIn(id: AgentId): void
  connectFailed(id: AgentId): void
  cancelConnect(id: AgentId): void
  disconnect(id: AgentId): void
  forget(id: AgentId): void
  ask(sheet: AgentSheet): void
  answer(v: 'yes' | 'no' | 'later'): void
  setCustom(patch: Partial<{ name: string; cmd: string }>): void
  addCustom(): void
  removeCustom(): void
  cycleLimit(id: AgentId, key: PermKey): void
  toggleShare(id: AgentId): void
  makeDefault(id: AgentId, quiet?: boolean): void
  edit(patch: Partial<Draft>): void
  savePrefs(): void
  clearFinished(): void
  newSession(agent?: AgentId, project?: ProjectId): void
  setForm(patch: Partial<Form>): void
  start(context: string[]): void
  decide(v: 'deny' | 'once' | 'always' | 'later'): void
  stopSession(id: string): void
  unblockSession(id: string, how: 'allow' | 'ro' | 'continue'): void
  instruct(id: string, text: string): void
  removeSession(id: string): void
  review(id: string): void
  focusSession(id: string): void
  openSession(id: string, sheet?: boolean, show?: 'git' | 'session'): void
  arrange(id: string): void
  setFilter(filter: AgentState['filter']): void
  pick(id: string): void
  showFile(path: string): void
  ownEditor(): void
  pickChange(path: string): void
  idle(): void
  visit(): void
  leave(): void
  reset(): void
}

const VIEW: View = { page: 'home', detail: 'claude', sheet: null, draft: null, saved: false, error: '', form: null, formError: '', filter: 'all', picked: null, file: {}, fileView: false, openChange: '' }
const SCENES: Record<string, Partial<View>> = {
  agentadd: { page: 'add' },
  agentconnect: { page: 'detail', detail: 'codex' },
  agentprefs: { page: 'prefs' },
  agentrooms: { page: 'rooms' },
}

/** Scenes that need data too. Nothing here is saved, notified or timed. */
function sceneState(scene: string): Partial<AgentState> {
  if (scene === 'agentlaunch') return { page: 'launch', form: newForm(initialData(), 'dev', 'claude', 'devpulse') }
  if (scene !== 'agentsessions' && scene !== 'agentwork' && scene !== 'agentapproval') return SCENES[scene] ?? {}
  let d = initialData()
  d = { ...d, st: { ...d.st, codex: 'ready' }, share: { ...d.share, codex: true } }
  const make = (agent: AgentId, project: ProjectId, name: string, steps: number, answers: 'once'[] = []) => {
    const r = createSession(d, { ...newForm(d, 'dev', agent, project), name }, [])
    let q = r.data.sessions[0]
    for (let n = 0; n < steps && q.phase === 'working'; n++) {
      q = advance(r.data, q)
      if (q.phase === 'waiting' && answers.length) q = answer(r.data, q, answers.shift()!)
    }
    d = { ...r.data, sessions: r.data.sessions.map((x) => (x.id === r.id ? q : x)) }
    return q
  }
  // agentwork answers the first request and stops at the second; agentapproval stops at the first.
  const a = make('claude', 'devpulse', 'Score trend', scene === 'agentsessions' ? SCRIPTS.devpulse.length : 9, scene === 'agentwork' ? ['once'] : [])
  const b = make('codex', 'moodmenu', 'Scoring review', 2)
  return { ...d, sessions: [a, b, ...d.sessions.slice(2)], focus: a.id, ...(scene === 'agentsessions' ? { picked: a.id, page: 'sessions' } : { fileView: true, sheet: scene === 'agentapproval' ? { kind: 'session', agent: a.agent, sid: a.id } : null }) }
}

const browserStorage = (): Storage_ | undefined => { try { return typeof window !== 'undefined' ? window.localStorage : undefined } catch { return undefined } }
const dataOf = ({ st, def, share, limits, custom, used, opts, sessions, focus, seq }: AgentData): AgentData => ({ st, def, share, limits, custom, used, opts, sessions, focus, seq })
const record = (title: string, detail: string, before: string, after: string, why: string) =>
  useHistory.getState().record({ cat: 'Agent', title, detail, before, after, can: false, why })
const say = (title: string, body: string, tone: 'mint' | 'amb') => useShell.getState().say(title, body, tone)

/** Whether a space already holds the session workspace. */
export const arranged = (wins: { app: string }[]) => wins.some((w) => w.app === 'session') && wins.some((w) => w.app === 'agent')

/** `visiting` and `onDesktop` are read at call time so tests can pass their own. */
export function createAgentStore(
  scheduler: Scheduler,
  storage?: Storage_,
  deps = { visiting: () => !!useSession.getState().mode, onDesktop: () => useSession.getState().phase === 'desktop' },
) {
  const timers = new Map<AgentId, number>()
  const stop = (id: AgentId) => { const t = timers.get(id); if (t !== undefined) scheduler.cancel(t); timers.delete(id) }
  const runs = new Map<string, number>() // one pending step per working session
  const halt = (sid: string) => { const t = runs.get(sid); if (t !== undefined) scheduler.cancel(t); runs.delete(sid) }
  const stopAll = () => { [...timers.keys()].forEach(stop); [...runs.keys()].forEach(halt) }
  /** Resolves approval notifications: those of one session, or all of them. */
  const settle = (word: string, sid?: string) => {
    for (const n of useNotify.getState().list)
      if (n.type === 'approval' && n.dest.session && (!sid || n.dest.session === sid)) useNotify.getState().resolve(n.id, word)
  }
  let saved = ''
  let own: AgentData | null = null // the person's own, while a guest or safe visit lasts
  const stored = () => { try { return parseAgents(storage?.getItem(KEY) ?? null) } catch { return null } }

  return create<AgentState & Actions>()((set, get) => {
    const put = (p: Partial<AgentState>) => {
      set(p)
      if (!get().persist || own || deps.visiting() || !storage) return
      const text = serializeAgents(get())
      if (text === saved) return
      try { storage.setItem(KEY, text); saved = text } catch { /* storage blocked: it still works for this session */ }
    }
    const find = (id: string) => get().sessions.find((q) => q.id === id)
    const swapped = (n: Session) => get().sessions.map((q) => (q.id === n.id ? n : q))
    const where = (q: Session) => `${q.name} · ${PROJECTS[q.project].name}`
    const tell = (q: Session, spec: { type: 'approval' | 'task' | 'warning' | 'system'; priority?: 'important'; title: string; body: string; detail?: string; action: string }) =>
      void useNotify.getState().deliver({ app: 'agent', detail: 'Simulated session', ...spec, dest: { app: 'agent', session: q.id } })
    const kick = () => {
      for (const q of get().sessions)
        if (q.phase !== 'working') halt(q.id)
        else if (!runs.has(q.id)) runs.set(q.id, scheduler.after(STEP_MS, () => step(q.id)))
    }
    const step = (sid: string) => {
      runs.delete(sid)
      const q = find(sid)
      if (!q || q.phase !== 'working') return
      const n = advance(get(), q), who = agentName(get(), n.agent), o = get().opts
      put({ sessions: swapped(n) })
      if (n.phase === 'waiting' && o.ask) {
        const need = SCRIPTS[n.project][n.i].need!
        tell(n, { type: 'approval', priority: 'important', title: `${who} is waiting for your approval`, body: `It asks to ${need.title}: ${need.cmd}`, detail: `${where(n)} · paused until you answer · simulated`, action: 'Review request' })
      }
      if (n.phase === 'done') {
        record(`${who} finished a session`, where(n), 'Session running', `${n.changes.length} files changed (simulated)`, 'Review the changes in the session. No real files were touched in this prototype.')
        if (o.done) tell(n, { type: 'task', title: `${who} finished: ${n.name}`, body: `${n.changes.length} files changed in ${PROJECTS[n.project].name}.`, action: 'View summary' })
      }
      if (n.phase === 'blocked') tell(n, { type: 'warning', priority: 'important', title: `${who} is blocked`, body: `${n.op} in ${n.name}.`, action: 'Open session' })
      kick()
    }
    const stopAgent = (id: AgentId) => { for (const q of get().sessions) if (q.agent === id && isLive(q)) get().stopSession(q.id) }
    // A question about an agent that was just taken away must not stay answerable.
    const unask = (id: AgentId) => (get().sheet?.agent === id ? null : get().sheet)

    return {
      ...(stored() ?? initialData()), ...VIEW, persist: true,
      load(scene) {
        stopAll()
        own = null
        set({ ...((scene === null && stored()) || initialData()), ...VIEW, ...(scene === null ? {} : sceneState(scene)), persist: scene === null })
        if (scene === null) settle('Stopped') // a request from before the reload can no longer be answered; a scene writes nothing
      },
      show: (page, detail) => set({ page, detail: detail ?? get().detail, draft: null, saved: false, error: '', formError: '' }),
      openHub(page = 'home', detail) {
        get().show(page, detail)
        const sh = useShell.getState()
        sh.open('hub')
        sh.setPanel(null)
        sh.closeToast()
      },
      connect(id) {
        put(setStatus(get(), id, 'signingin'))
        say(`Continue with ${AGENTS[id].by}`, 'Authentication happens with the provider, outside MOSAIC.', 'amb')
      },
      signedIn(id) {
        record(`Connected ${agentName(get(), id)}`, `Signed in with ${AGENTS[id].by}`, 'Signed out', 'Signed in', 'Sign out from Agent Hub.')
        put({ ...setStatus(get(), id, 'ready'), sheet: get().share[id] ? get().sheet : { kind: 'grant', agent: id } })
      },
      connectFailed: (id) => put(setStatus(get(), id, 'failed')),
      cancelConnect: (id) => put(setStatus(get(), id, 'signedout')),
      disconnect(id) {
        stop(id)
        stopAgent(id)
        record(`Disconnected ${agentName(get(), id)}`, 'Simulated sign-out', 'Connected', 'Not authenticated', 'Connect again from Agent Hub.')
        put({ ...engine.disconnect(get(), id, 'signedout'), sheet: unask(id) })
      },
      forget(id) {
        stop(id)
        stopAgent(id)
        put({ ...engine.disconnect(get(), id, 'missing'), sheet: unask(id) })
      },
      ask: (sheet) => set({ sheet }),
      answer(v) {
        const q = get().sheet
        if (!q || q.kind === 'session' || !deps.onDesktop()) return // sessions are answered by decide()
        const id = q.agent, name = agentName(get(), id), by = AGENTS[id].by, yes = v === 'yes'
        set({ sheet: null })
        if (v === 'later') return
        if (q.kind === 'grant') {
          if (id === 'claude') // the only agent the sample notes name
            for (const n of useNotify.getState().list)
              if (n.dest.app === 'hub' && n.dest.sheet === 'grant') useNotify.getState().resolve(n.id, yes ? 'Allowed' : 'Denied')
          const access = `Project read, edits inside the project, sharing with ${by}`
          record(`${yes ? 'Granted' : 'Declined'} workspace access for ${name}`, 'DevPulse', get().share[id] ? access : 'No access', yes ? access : 'No access', 'Change it in Agent Hub. Data already sent cannot be recalled.')
          return put({ share: { ...get().share, [id]: yes } })
        }
        if (!yes) return
        if (q.kind === 'locate') return put(setStatus(get(), id, 'signedout'))
        stop(id)
        put(setStatus(get(), id, 'installing'))
        timers.set(id, scheduler.after(INSTALL_MS, () => {
          timers.delete(id)
          record(`Installed ${name}`, 'Provider’s installer', 'Not installed', 'Installed, signed out', 'Uninstall using the provider’s instructions.')
          put(setStatus(get(), id, 'signedout'))
          say(`${name} installed`, `Connect it to sign in with ${by}.`, 'mint')
        }))
      },
      setCustom: (patch) => put({ custom: { ...get().custom, ...patch }, error: '' }),
      addCustom() {
        const r = engine.addCustom(get())
        if ('error' in r) return set({ error: r.error })
        put({ ...r.data, error: '' })
        say('Program added (simulated)', 'Nothing was installed or run.', 'mint')
      },
      removeCustom() {
        stop('custom')
        stopAgent('custom')
        put({ ...engine.removeCustom(get()), sheet: unask('custom') })
      },
      cycleLimit: (id, key) => put(engine.cycleLimit(get(), id, key)),
      toggleShare: (id) => put({ share: { ...get().share, [id]: !get().share[id] } }),
      makeDefault(id, quiet) {
        if (quiet) return put(engine.setDefault(get(), id)) // a mode switch or its Undo: the switch says it
        if (id === 'agy') return say('Not simulated', 'Antigravity CLI cannot be the default in this prototype.', 'amb')
        put(engine.setDefault(get(), id))
        say(`${agentName(get(), id)} is the default`, 'New agent terminals and “Ask agent” start with it.', 'mint')
      },
      edit: (patch) => set({ draft: { ...(get().draft ?? { def: get().def, ...get().opts }), ...patch }, saved: false }),
      savePrefs() {
        const d = get().draft
        if (!d) return set({ saved: true })
        const { def, byMode, ...opts } = d
        if (byMode) useModes.getState().setAgents(byMode)
        put({ def: engine.setDefault(get(), def).def, opts, draft: null, saved: true })
      },
      // 'done' and 'stopped' are finished; a live session still needs the person.
      clearFinished() {
        const sessions = get().sessions.filter(isLive)
        put({ sessions, picked: null, focus: sessions.some((q) => q.id === get().focus) ? get().focus : null })
        kick()
      },
      newSession(agent, project) {
        if (agent === 'agy') return say('Not simulated', 'Antigravity CLI sessions are not part of this prototype.', 'amb')
        const modes = useModes.getState()
        const form = newForm(get(), useShell.getState().current, agent, project, modes.list.find((m) => m.id === modes.active))
        get().openHub('launch')
        set({ form })
      },
      setForm(patch) {
        const f = get().form
        if (!f) return
        let n: Form = { ...f, ...patch }
        if (patch.project && patch.project !== f.project) {
          const P = PROJECTS[patch.project]
          n = { ...n, dir: P.dir, task: f.task === PROJECTS[f.project].task ? P.task : f.task, context: [] }
        }
        if (patch.profile) { const perms = PROFILES[patch.profile].perms; if (perms) n.perms = { ...perms } }
        else if (patch.perms) n.profile = 'custom'
        if (patch.agent && patch.agent !== f.agent) n = { ...n, why: 'chosen by you', share: false } // consent was for the other provider
        set({ form: n, formError: '' })
      },
      start(context) {
        const f = get().form
        if (!f) return
        const error = validate(get(), f)
        if (error) return set({ formError: error })
        const name = agentName(get(), f.agent)
        if (f.share && !get().share[f.agent]) record(`Turned on sharing for ${name}`, `Sending to ${AGENTS[f.agent].by}`, 'Sharing off', `Sharing with ${AGENTS[f.agent].by}`, 'Turn it off in Agent Hub. Data already sent cannot be recalled.')
        const { data, id } = createSession(get(), f, context)
        const q = data.sessions.find((x) => x.id === id)!
        record(`Started a ${name} session`, `${where(q)} · ${PROFILES[q.profile].name}`, 'No session', 'Session running (simulated)', 'Stop it from the session window.')
        put({ ...data, picked: id, page: 'sessions', form: null, formError: '' })
        get().openSession(id)
      },
      decide(v) {
        const sheet = get().sheet
        if (sheet?.kind !== 'session' || !deps.onDesktop()) return
        const q = find(sheet.sid)
        set({ sheet: null })
        if (v === 'later' || !q || q.phase !== 'waiting') return kick()
        const n = answer(get(), q, v)
        if (n === q) return
        const need = SCRIPTS[q.project][q.i].need!, refused = v !== 'deny' && !allows(get(), q, v)
        const word = v === 'deny' || refused ? 'Denied' : v === 'always' ? 'Allowed for this session' : 'Allowed once'
        settle(word, q.id)
        put({ sessions: swapped(n) })
        useShell.getState().closeToast()
        record(`${word}: ${need.cmd}`, `${agentName(get(), q.agent)} · ${q.name}`, 'Session paused', word,
          refused ? 'A limit or the sharing setting now forbids it, so it was not done.' : v === 'deny' ? 'The agent continued without it.' : 'What a command, change or download has done cannot be taken back from here.')
        kick()
      },
      stopSession(id) {
        const q = find(id)
        if (!q || !isLive(q)) return
        halt(id)
        settle('Stopped', id)
        const sheet = get().sheet
        put({ sessions: swapped(stopped(q, 'Stopped by you', 'Stopped by you. Changes made so far are kept.', 'You stopped the session')), sheet: sheet?.kind === 'session' && sheet.sid === id ? null : sheet })
        const who = agentName(get(), q.agent)
        record(`Stopped a ${who} session`, q.name, 'Session running', 'Session ended', 'Changes made so far stay in the simulated project.')
        if (get().opts.stop) tell(q, { type: 'system', title: `${who} session stopped`, body: q.name, action: 'Open session' })
        kick()
      },
      unblockSession(id, how) {
        const q = find(id)
        if (!q || !deps.onDesktop()) return
        const n = unblock(get(), q, how)
        if (!n) {
          if (q.block === 'auth' && get().st[q.agent] !== 'ready') say(`${agentName(get(), q.agent)} is still not connected`, 'Connect it first, then continue the session.', 'amb')
          return
        }
        // A sample that goes on becomes the person's own, and takes one of the three places.
        if (!isOpen(q) && get().sessions.filter(isOpen).length >= 3) return say('Three sessions are already open', 'Stop one first.', 'amb')
        put({ sessions: swapped({ ...n, sample: false }) })
        if (how === 'allow') {
          const word = q.block === 'read' ? 'reading' : 'editing'
          record(`Allowed ${word} for this session`, `${agentName(get(), q.agent)} · ${q.name}`, 'Session blocked', 'Allowed for this session', 'What a change has done cannot be taken back from here.')
        }
        kick()
      },
      instruct(id, text) {
        const q = find(id), line = text.trim()
        if (!q || !isLive(q) || !line) return
        if (engine.looksSecret(line)) return say('Instruction not added', 'Leave keys and passwords out of it.', 'amb')
        put({ sessions: swapped(said(q, line)) })
        kick()
      },
      removeSession(id) {
        const q = find(id)
        if (!q || isLive(q)) return
        put({ sessions: get().sessions.filter((x) => x.id !== id), picked: null, focus: get().focus === id ? null : get().focus })
        kick()
      },
      review(id) {
        const q = find(id)
        if (q?.phase === 'waiting') { set({ sheet: { kind: 'session', agent: q.agent, sid: id } }); useShell.getState().closeToast() }
        kick()
      },
      focusSession(id) {
        if (find(id)) put({ focus: id })
        kick()
      },
      // Only a click leads here: the workspace (or just the terminal), Agent Hub out of the way. The sheet only for a request still waiting.
      openSession(id, sheet, show) {
        const q = find(id)
        if (!q) return
        const space = PROJECTS[q.project].space, now = get().sheet
        if (space && space !== useShell.getState().current) useShell.getState().setSpace(space)
        const sh = useShell.getState()
        if (get().opts.layout && !arranged(sh.sets[sh.current])) get().arrange(id)
        else sh.open('agent')
        sh.minimize('hub')
        if (show) sh.open(show)
        sh.setLayer(null)
        sh.setPanel(null)
        sh.closeToast()
        set({ fileView: true, sheet: sheet && q.phase === 'waiting' ? { kind: 'session', agent: q.agent, sid: id } : now?.kind === 'session' ? null : now })
        get().focusSession(id)
      },
      // Only from a click: openSession, or the terminal's "Open beside editor".
      arrange(id) {
        const q = find(id)
        if (!q) return
        const sh = useShell.getState(), wins = sh.sets[sh.current]
        sh.applyPreset('workspace') // through the shell, so Arrange can undo it
        if (q.project !== 'devpulse' && !wins.some((w) => w.app === 'web')) sh.minimize('web')
        sh.minimize('hub')
        set({ fileView: true })
      },
      setFilter: (filter) => set({ filter, picked: null }),
      pick: (picked) => set({ picked }),
      showFile(path) {
        const q = focusOf(get())
        if (!q) return
        set({ file: { ...get().file, [q.id]: path }, fileView: true })
        useShell.getState().open('code')
      },
      ownEditor: () => set({ fileView: false }),
      pickChange: (openChange) => set({ openChange }),
      // Sign out, restart or a visit: no install or sign-in carries on.
      idle() {
        stopAll()
        const st = { ...get().st }
        for (const id of engine.AGENT_IDS) st[id] = st[id] === 'installing' ? 'missing' : st[id] === 'signingin' ? 'signedout' : st[id]
        const sessions = get().sessions.map((q) => (isOpen(q) ? stopped(q, 'Stopped when the desktop session ended', 'Stopped: you signed out or restarted.') : q))
        settle('Stopped')
        put({ st, sheet: null, sessions })
      },
      // A guest or safe visit starts from the sample agents. set, not put: nothing from a visit is ever saved.
      visit() {
        get().idle()
        own ??= dataOf(get())
        set({ ...initialData(), ...VIEW })
      },
      leave() {
        if (!own) return
        stopAll() // an install started in the visit must not land in the person's data
        set({ ...own, ...VIEW })
        own = null
      },
      reset() {
        stopAll()
        // A reset during a visit resets only the visit: the person's saved data and `own` stay.
        if (!deps.visiting()) {
          own = null
          if (get().persist) { try { storage?.removeItem(KEY) } catch { /* blocked */ } saved = '' }
        }
        set({ ...initialData(), ...VIEW })
        useNotify.getState().dropSessions()
        say('Agent demo data reset', 'Sample connections, sessions and preferences are restored.', 'mint')
      },
    }
  })
}

export const useAgents = createAgentStore(appScheduler, browserStorage())

// The same condition under which the Code window swaps in the session file (appBody).
blindWhile((app) => app === 'code' && useAgents.getState().fileView && !!focusOf(useAgents.getState()))

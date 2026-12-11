import { create } from 'zustand'
import type { Scheduler } from '../../sim/scheduler'
import { appScheduler, useShell } from '../../store/shell'
import { useHistory } from '../history/store'
import { useNotify } from '../notify/store'
import { useSession } from '../session/store'
import * as engine from './engine'
import { agentName, initialData, parseAgents, serializeAgents, setStatus, type AgentData, type AgentId, type Opts, type PermKey } from './engine'
import { AGENTS } from './fixtures'

const KEY = 'mosaic.agents.v1'
const INSTALL_MS = 2600
type Storage_ = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export type Page = 'home' | 'add' | 'detail' | 'prefs' | 'rooms'
export type AgentSheet = { kind: 'grant' | 'install' | 'locate'; agent: AgentId }
export type Draft = Opts & { def: AgentId }
type View = { page: Page; detail: AgentId; sheet: AgentSheet | null; draft: Draft | null; saved: boolean; error: string }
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
  makeDefault(id: AgentId): void
  edit(patch: Partial<Draft>): void
  savePrefs(): void
  clearFinished(): void
  idle(): void
  visit(): void
  leave(): void
  reset(): void
}

const VIEW: View = { page: 'home', detail: 'claude', sheet: null, draft: null, saved: false, error: '' }
const SCENES: Record<string, Partial<View>> = {
  agentadd: { page: 'add' },
  agentconnect: { page: 'detail', detail: 'codex' },
  agentprefs: { page: 'prefs' },
  agentrooms: { page: 'rooms' },
}

const browserStorage = (): Storage_ | undefined => { try { return typeof window !== 'undefined' ? window.localStorage : undefined } catch { return undefined } }
const dataOf = ({ st, def, share, limits, custom, used, opts, sessions, focus, seq }: AgentData): AgentData => ({ st, def, share, limits, custom, used, opts, sessions, focus, seq })
const record = (title: string, detail: string, before: string, after: string, why: string) =>
  useHistory.getState().record({ cat: 'Agent', title, detail, before, after, can: false, why })
const say = (title: string, body: string, tone: 'mint' | 'amb') => useShell.getState().say(title, body, tone)

/** `visiting` and `onDesktop` are read at call time so tests can pass their own. */
export function createAgentStore(
  scheduler: Scheduler,
  storage?: Storage_,
  deps = { visiting: () => !!useSession.getState().mode, onDesktop: () => useSession.getState().phase === 'desktop' },
) {
  const timers = new Map<AgentId, number>()
  const stop = (id: AgentId) => { const t = timers.get(id); if (t !== undefined) scheduler.cancel(t); timers.delete(id) }
  const stopAll = () => [...timers.keys()].forEach(stop)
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
    // A question about an agent that was just taken away must not stay answerable.
    const unask = (id: AgentId) => (get().sheet?.agent === id ? null : get().sheet)

    return {
      ...(stored() ?? initialData()), ...VIEW, persist: true,
      load(scene) {
        stopAll()
        own = null
        set({ ...((scene === null && stored()) || initialData()), ...VIEW, ...(scene === null ? {} : SCENES[scene]), persist: scene === null })
      },
      show: (page, detail) => set({ page, detail: detail ?? get().detail, draft: null, saved: false, error: '' }),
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
        record(`Disconnected ${agentName(get(), id)}`, 'Simulated sign-out', 'Connected', 'Not authenticated', 'Connect again from Agent Hub.')
        put({ ...engine.disconnect(get(), id, 'signedout'), sheet: unask(id) })
      },
      forget(id) {
        stop(id)
        put({ ...engine.disconnect(get(), id, 'missing'), sheet: unask(id) })
      },
      ask: (sheet) => set({ sheet }),
      answer(v) {
        const q = get().sheet
        if (!q || !deps.onDesktop()) return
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
        put({ ...engine.removeCustom(get()), sheet: unask('custom') })
      },
      cycleLimit: (id, key) => put(engine.cycleLimit(get(), id, key)),
      toggleShare: (id) => put({ share: { ...get().share, [id]: !get().share[id] } }),
      makeDefault(id) {
        if (id === 'agy') return say('Not simulated', 'Antigravity CLI cannot be the default in this prototype.', 'amb')
        put(engine.setDefault(get(), id))
        say(`${agentName(get(), id)} is the default`, 'New agent terminals and “Ask agent” start with it.', 'mint')
      },
      edit: (patch) => set({ draft: { ...(get().draft ?? { def: get().def, ...get().opts }), ...patch }, saved: false }),
      savePrefs() {
        const d = get().draft
        if (!d) return set({ saved: true })
        const { def, ...opts } = d
        put({ def: engine.setDefault(get(), def).def, opts, draft: null, saved: true })
      },
      // 'done' and 'stopped' are finished; a blocked session still needs the person.
      clearFinished: () => put({ sessions: get().sessions.filter((q) => q.phase === 'blocked') }),
      // Sign out, restart or a visit: no install or sign-in carries on.
      idle() {
        stopAll()
        const st = { ...get().st }
        for (const id of engine.AGENT_IDS) st[id] = st[id] === 'installing' ? 'missing' : st[id] === 'signingin' ? 'signedout' : st[id]
        put({ st, sheet: null })
      },
      // A guest or safe visit starts from the sample agents. set, not put: nothing from a visit is ever saved.
      visit() {
        stopAll()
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
        say('Agent demo data reset', 'Sample connections, sessions and preferences are restored.', 'mint')
      },
    }
  })
}

export const useAgents = createAgentStore(appScheduler, browserStorage())

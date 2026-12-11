import { AGENTS, SESSIONS } from './fixtures'
import { parseSessions, type Session } from './sessions'

export const AGENT_IDS = ['claude', 'gemini', 'codex', 'custom', 'agy'] as const
export type AgentId = (typeof AGENT_IDS)[number]
const STATUSES = ['ready', 'signedout', 'signingin', 'failed', 'missing', 'installing'] as const
export type Status = (typeof STATUSES)[number]
const LEVELS = ['allow', 'ask', 'off'] as const // loosest first
export type Level = (typeof LEVELS)[number]
export const PERM_KEYS = ['read', 'edit', 'run', 'net'] as const
export type PermKey = (typeof PERM_KEYS)[number]
export type Perms = Record<PermKey, Level> // read and edit are only 'allow' | 'off'
const PROFILE_IDS = ['readonly', 'developer', 'restricted', 'custom'] as const
export type ProfileId = (typeof PROFILE_IDS)[number]
export type Opts = { bySpace: Record<'dev' | 'study' | 'reel', AgentId | ''>; profile: ProfileId; done: boolean; ask: boolean; stop: boolean; keep: 5 | 10 | 25; text: 11 | 12 | 14; layout: boolean; spine: boolean }
export type AgentData = { st: Record<AgentId, Status>; def: AgentId; share: Record<AgentId, boolean>; limits: Partial<Record<AgentId, Partial<Perms>>>; custom: { name: string; cmd: string }; used: Partial<Record<AgentId, string>>; opts: Opts; sessions: Session[]; focus: string | null; seq: number }

export function initialData(): AgentData {
  return {
    st: { claude: 'ready', gemini: 'ready', codex: 'signedout', custom: 'missing', agy: 'missing' },
    def: 'claude',
    share: { claude: true, gemini: true, codex: false, custom: false, agy: false },
    limits: {},
    custom: { name: '', cmd: '' },
    used: { claude: 'Today, 14:05', codex: 'Tue 24 Nov', gemini: 'Wed 25 Nov' },
    opts: { bySpace: { dev: '', study: '', reel: '' }, profile: 'developer', done: true, ask: true, stop: false, keep: 10, text: 12, layout: true, spine: true },
    sessions: SESSIONS,
    focus: null,
    seq: 3,
  }
}

export const agentName = (d: AgentData, id: AgentId): string => (id === 'custom' && d.st.custom !== 'missing' && d.custom.name.trim()) || AGENTS[id].name

export function looksSecret(text: string): boolean {
  // name=value or name: value, including compound names such as AWS_SECRET_ACCESS_KEY
  if (/(api[_-]?key|token|password|secret)[A-Za-z0-9_-]*\s*[:=]/i.test(text)) return true
  // --flag value
  if (/--([A-Za-z0-9]+[_-])*(api[_-]?key|token|password|secret)\s+\S/i.test(text)) return true
  if (/\b(sk-|ghp_|github_pat_|AKIA|AIza)[A-Za-z0-9_-]{16,}/.test(text)) return true
  return (text.match(/[A-Za-z0-9_-]{32,}/g) ?? []).some((run) => /[A-Za-z]/.test(run) && /\d/.test(run))
}

export function cap(limits: Partial<Perms> | undefined, perms: Perms): Perms {
  const out = { ...perms }
  for (const key of PERM_KEYS) {
    const limit = limits?.[key]
    if (limit && LEVELS.indexOf(limit) > LEVELS.indexOf(out[key])) out[key] = limit
  }
  return out
}

export const levelsFor = (key: PermKey): readonly Level[] => (key === 'read' || key === 'edit' ? ['allow', 'off'] : LEVELS)

export function cycleLimit(d: AgentData, id: AgentId, key: PermKey): AgentData {
  const levels = levelsFor(key)
  const next = levels[(levels.indexOf(d.limits[id]?.[key] ?? 'allow') + 1) % levels.length]
  return { ...d, limits: { ...d.limits, [id]: { ...d.limits[id], [key]: next } } }
}

export const setStatus = (d: AgentData, id: AgentId, st: Status): AgentData => ({ ...d, st: { ...d.st, [id]: st } })

export const disconnect = (d: AgentData, id: AgentId, to: 'signedout' | 'missing'): AgentData => ({ ...setStatus(d, id, to), share: { ...d.share, [id]: false } })

export function addCustom(d: AgentData): { data: AgentData } | { error: string } {
  const name = d.custom.name.trim()
  const cmd = d.custom.cmd.trim()
  if (!name || !cmd) return { error: 'Give the agent a name and the command that starts it.' }
  if (looksSecret(name) || looksSecret(cmd)) return { error: 'Leave keys and passwords out of the name and command.' }
  return { data: setStatus({ ...d, custom: { name, cmd } }, 'custom', 'signedout') }
}

export function removeCustom(d: AgentData): AgentData {
  const bySpace = { ...d.opts.bySpace }
  for (const key of Object.keys(bySpace) as (keyof Opts['bySpace'])[]) if (bySpace[key] === 'custom') bySpace[key] = ''
  return { ...disconnect(d, 'custom', 'missing'), custom: { name: '', cmd: '' }, def: d.def === 'custom' ? 'claude' : d.def, opts: { ...d.opts, bySpace } }
}

export const setDefault = (d: AgentData, id: AgentId): AgentData => (id === 'agy' ? d : { ...d, def: id })

// A secret typed into the form but not yet refused must not reach storage.
const safeCustom = ({ name, cmd }: AgentData['custom']) => (looksSecret(name) || looksSecret(cmd) ? { name: '', cmd: '' } : { name, cmd })

export function serializeAgents(d: AgentData): string {
  const { st, def, share, limits, used, opts, sessions, focus, seq } = d
  return JSON.stringify({ v: 1, st, def, share, limits, custom: safeCustom(d.custom), used, opts, sessions, focus, seq })
}

export const obj = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {})
export const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback)
export const pick = <T, F>(list: readonly T[], v: unknown, fallback: F): T | F => (list.includes(v as T) ? (v as T) : fallback)

export function parseAgents(text: string | null): AgentData | null {
  let raw: Record<string, unknown>
  try {
    raw = obj(JSON.parse(text ?? 'null'))
  } catch {
    return null
  }
  if (raw.v !== 1) return null

  const d = initialData()
  const st = obj(raw.st)
  const share = obj(raw.share)
  const limits = obj(raw.limits)
  const used = obj(raw.used)
  for (const id of AGENT_IDS) {
    const status = pick(STATUSES, st[id], d.st[id])
    d.st[id] = status === 'signingin' ? 'signedout' : status === 'installing' ? 'missing' : status
    d.share[id] = bool(share[id], d.share[id])
    if (typeof used[id] === 'string') d.used[id] = used[id]
    const stored = obj(limits[id])
    for (const key of PERM_KEYS) {
      const level = pick(levelsFor(key), stored[key], undefined)
      if (level) d.limits[id] = { ...d.limits[id], [key]: level }
    }
  }
  const usable = AGENT_IDS.filter((id) => id !== 'agy')
  d.def = pick(usable, raw.def, d.def)

  const custom = obj(raw.custom)
  d.custom = safeCustom({ name: str(custom.name), cmd: str(custom.cmd) })
  // An added program without its name and command cannot be started.
  const added = d.custom.name.trim() && d.custom.cmd.trim()
  const checked = added ? d : { ...disconnect(d, 'custom', 'missing'), def: d.def === 'custom' ? ('claude' as const) : d.def }

  const o = obj(raw.opts)
  const spaces = obj(o.bySpace)
  const space = (key: string) => pick(added ? usable : usable.filter((id) => id !== 'custom'), spaces[key], '' as const)
  const base = d.opts
  checked.opts = {
    bySpace: { dev: space('dev'), study: space('study'), reel: space('reel') },
    profile: pick(PROFILE_IDS, o.profile, base.profile),
    done: bool(o.done, base.done),
    ask: bool(o.ask, base.ask),
    stop: bool(o.stop, base.stop),
    keep: pick([5, 10, 25] as const, o.keep, base.keep),
    text: pick([11, 12, 14] as const, o.text, base.text),
    layout: bool(o.layout, base.layout),
    spine: bool(o.spine, base.spine),
  }
  const sessions = parseSessions(raw.sessions)
  if (sessions) {
    checked.sessions = sessions
    checked.focus = sessions.some((s) => s.id === raw.focus) ? (raw.focus as string) : null
    // a new id must never repeat one that is stored
    const top = Math.max(0, ...sessions.map((s) => Number(/^s(\d+)$/.exec(s.id)?.[1] ?? 0)))
    checked.seq = Math.max(top, typeof raw.seq === 'number' && Number.isFinite(raw.seq) ? Math.trunc(raw.seq) : 3)
  }
  return checked
}

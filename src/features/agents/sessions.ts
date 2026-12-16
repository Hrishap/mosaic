// The session engine: pure. One call is one scripted step; timers, History and notifications belong to the store.
// Ported from design/source Desktop.dc.html (agNew, agAdvance, agApply, agAnswer, agFinish, agStart, agStopAll).
import { AGENT_IDS, cap, levelsFor, looksSecret, obj, PERM_KEYS, pick, str, type AgentData, type AgentId, type PermKey, type Perms, type ProfileId } from './engine'
import { AGENTS, PROFILES } from './fixtures'
import { PROJECT_IDS, PROJECTS, SCRIPTS, type Need } from './scripts'

export type ProjectId = (typeof PROJECT_IDS)[number]
const PHASES = ['working', 'waiting', 'blocked', 'done', 'stopped'] as const
export type Phase = (typeof PHASES)[number]
export type Cat = 'folder' | 'run' | 'edit' | 'net'
const CLASSES = ['', 'dim', 'task', 'ok', 'warn', 'err', 'ask', 'done'] as const
export type LogClass = (typeof CLASSES)[number]
const BLOCKS = ['read', 'edit', 'share', 'auth'] as const
export type Change = { path: string; st: 'A' | 'M' | 'D'; add: number; del: number; diff: ['+' | '-' | ' ', string][] }
export type Session = {
  id: string; agent: AgentId; project: ProjectId; dir: string; name: string; task: string; profile: ProfileId; perms: Perms; context: string[]
  grants: Partial<Record<Cat, boolean>>; flags: { tested?: boolean; covered?: boolean }; phase: Phase; block?: (typeof BLOCKS)[number]; i: number
  req: { cat: Cat; setting: string } | null; ro: boolean; changes: Change[]; read: string[]; log: [string, LogClass][]; activity: [string, string][]
  started: string; mins: number; last: string; op: string; sample: boolean
}
export type Form = { agent: AgentId; why: string; project: ProjectId; dir: string; name: string; task: string; profile: ProfileId; perms: Perms; context: string[]; note: string; share: boolean }

export const isLive = (s: Session): boolean => s.phase === 'working' || s.phase === 'waiting' || s.phase === 'blocked'
export const isOpen = (s: Session): boolean => s.phase === 'working' || s.phase === 'waiting' || (s.phase === 'blocked' && !s.sample)

const key = (c: Cat): PermKey => (c === 'folder' ? 'read' : c)
/** What the session may do right now: its own permissions, narrowed by the agent's limits as they stand. */
const eff = (d: AgentData, s: Session): Perms => cap(d.limits[s.agent], s.perms)
const stamp = (s: Session): string => { const t = 860 + s.mins; return `${String(Math.floor(t / 60) % 24).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}` }
const note = (s: Session, text: string): Session => ({ ...s, last: stamp(s), activity: [[stamp(s), text] as [string, string], ...s.activity].slice(0, 14) })
const merge = (list: Change[], add: Change[] = []): Change[] => add.reduce((out, c) => [...out.filter((x) => x.path !== c.path), c], list)
const blocked = (s: Session, block: NonNullable<Session['block']>, op: string, line: string, text: string): Session => note({ ...s, phase: 'blocked', block, op, log: [...s.log, [line, 'err']] }, text)

export function newForm(d: AgentData, space: string, agent?: AgentId, project: ProjectId = 'devpulse', mode?: { agent: AgentId | ''; name: string }): Form {
  const P = PROJECTS[project]
  const pref = d.opts.bySpace[(P.space || space) as keyof AgentData['opts']['bySpace']]
  const by = mode?.agent && d.st[mode.agent] === 'ready' ? { id: mode.agent, why: `preferred in ${mode.name} mode` }
    : pref && d.st[pref] === 'ready' ? { id: pref, why: 'preferred in this space' } : { id: d.def, why: 'your default agent' }
  const profile = d.opts.profile
  return { agent: agent ?? by.id, why: agent && agent !== by.id ? 'chosen by you' : by.why, project, dir: P.dir, name: '', task: P.task, profile, perms: { ...(PROFILES[profile].perms ?? PROFILES.developer.perms!) }, context: [], note: '', share: false }
}

export function validate(d: AgentData, f: Form): string | null {
  const P = PROJECTS[f.project]
  if (d.st[f.agent] !== 'ready') return `${AGENTS[f.agent].name} is not connected. Connect it first.`
  if (!(f.dir === P.dir || f.dir.startsWith(`${P.dir}/`)) || f.dir.split('/').includes('..')) return `That folder is not available inside ${P.name}. Use ${P.dir} or a folder in it.`
  const rel = f.dir.slice(P.dir.length + 1)
  const known = P.tree.map((t) => t.split('/').slice(0, -1).join('/')).filter(Boolean)
  if (f.dir !== P.dir && !known.some((k) => k === rel || k.startsWith(`${rel}/`))) return `There is no folder ${f.dir} in this sample project.`
  if (!d.share[f.agent] && !f.share) return `Turn on sending to ${AGENTS[f.agent].by}. The agent cannot work without it.`
  if (!f.task.trim()) return 'Describe the first task.'
  if ([f.name, f.task, f.note].some(looksSecret)) return 'Leave keys and passwords out of the name, task and note.'
  if (d.sessions.filter(isOpen).length >= 3) return 'Three sessions are already open. Stop one first.'
  return null
}

/** The caller has validated. */
export function createSession(d: AgentData, f: Form, context: string[]): { data: AgentData; id: string } {
  const seq = d.seq + 1
  const id = `s${seq}`
  const task = f.task.trim()
  const s: Session = {
    id, agent: f.agent, project: f.project, dir: f.dir, name: f.name.trim() || task.slice(0, 28), task, profile: f.profile, perms: cap(d.limits[f.agent], f.perms), context, grants: {}, flags: {}, phase: 'working', i: 0, req: null, ro: false,
    changes: [], read: [], started: 'Today 14:20', mins: 0, last: '14:20', op: 'Starting', sample: false,
    log: [[`$ cd ${f.dir}`, 'dim'], [`$ ${f.agent === 'custom' ? 'your-agent' : f.agent}`, 'dim'], ['Sample session drawn by MOSAIC. Not the provider’s interface. Output follows a prepared script.', 'dim'], ['', ''], [`› ${task}`, 'task'],
      ...(context.length ? [[`  context you approved: ${context.join(', ')}`, 'dim'] as [string, LogClass]] : []), ...(f.note.trim() ? [[`  your note: ${f.note.trim()}`, 'dim'] as [string, LogClass]] : [])],
    activity: [['14:20', 'Session started']],
  }
  const all = [s, ...d.sessions]
  // trimming only ever drops sessions that are not open, oldest first (the list is newest first)
  let room = Math.max(d.opts.keep, 4) - all.filter(isOpen).length
  const share = f.share ? { ...d.share, [f.agent]: true } : d.share
  return { id, data: { ...d, seq, share, focus: id, sessions: all.filter((q) => isOpen(q) || room-- > 0), used: { ...d.used, [f.agent]: 'Today, 14:20' } } }
}

function apply(s: Session, need: Need, yes: boolean, how: string): Session {
  return note({ ...s, i: s.i + 1, phase: 'working', req: null, flags: need.flag ? { ...s.flags, [need.flag]: yes } : s.flags, log: [...s.log, [`  ${how}`, yes ? 'ok' : 'err'], ...(yes ? need.yes : need.no)], changes: merge(s.changes, yes ? need.yesCh : need.noCh) }, `${yes ? 'Ran: ' : 'Skipped: '}${need.cmd}`)
}

function finish(s: Session): Session {
  const n = s.changes.length
  const notes = [s.flags.tested === false && 'Not tested.', s.flags.covered === false && 'Coverage not measured.', s.ro && 'Plan only: nothing was written.'].filter(Boolean)
  return note({ ...s, phase: 'done', req: null, op: 'Finished', log: [...s.log, ['', ''], [`Done. ${n} ${n === 1 ? 'file' : 'files'} changed.${notes.length ? ` ${notes.join(' ')}` : ''}`, 'done']] }, 'Finished')
}

/** One step. Limits and sharing are read from `d` every time. */
export function advance(d: AgentData, s: Session): Session {
  if (s.phase !== 'working') return s
  const p = eff(d, s)
  const x = SCRIPTS[s.project][s.i]
  if (!d.share[s.agent]) return blocked(s, 'share', 'Sharing is off', 'Blocked: sending to the provider is off.', 'Blocked: sharing is off')
  if (p.read !== 'allow') return blocked(s, 'read', 'Reading is denied', 'Blocked: this session may not read the project.', 'Blocked: read is denied')
  if (!x) return finish(s)
  const n: Session = { ...s, mins: s.mins + 1, op: x.op }
  const granted = (c: Cat) => !!n.grants[c] && p[key(c)] !== 'off' // a grant never outlives a limit
  if (x.writes && (n.ro || (p.edit !== 'allow' && !granted('edit')))) {
    if (!n.ro) return blocked(n, 'edit', 'Editing is denied', 'Blocked: the next step edits files, and this session may not edit.', 'Blocked: editing is denied')
    const verb = { A: 'create', M: 'edit', D: 'delete' }
    return note({ ...n, i: n.i + 1, op: `${x.op} (plan only)`, log: [...n.log, ...(x.ch ?? []).map((c): [string, LogClass] => [`  would ${verb[c.st]} ${c.path} (not written)`, 'warn'])] }, `${x.op} described, nothing written`)
  }
  if (x.need) {
    const k = x.need.cat
    const setting = p[key(k)]
    const skip = (why: string) => note({ ...n, i: n.i + 1, log: [...n.log, [`  ${why}`, 'warn'], ...x.need!.no] }, why)
    if (k === 'edit' && n.ro) return skip('would ask to change package.json (plan only)')
    if (granted(k)) return apply(n, x.need, true, 'allowed for this session')
    if ((k === 'run' || k === 'net') && setting === 'allow') return apply(n, x.need, true, 'allowed by this session’s permissions')
    if (setting === 'off') return skip(`${k === 'run' ? 'terminal commands are off' : k === 'net' ? 'internet access is off' : 'editing is off'} for this session`)
    const word = k === 'run' ? 'terminal command' : k === 'net' ? 'internet access' : k === 'edit' ? 'file change' : 'folder access'
    const shown = k === 'run' || k === 'net' ? 'Ask' : k === 'edit' ? 'Edit allowed · protected file asks' : 'Only the project folder is open'
    return note({ ...n, phase: 'waiting', op: 'Waiting for your approval', req: { cat: k, setting: shown }, log: [...n.log, [`  asks to ${x.need.title}: ${x.need.cmd}`, 'ask']] }, `Asked for ${word}`)
  }
  return note({ ...n, i: n.i + 1, log: [...n.log, ...(x.say ?? [])], changes: merge(n.changes, x.ch), read: x.read ?? n.read }, x.op)
}

/** Whether this answer really lets the step run: a limit or sharing turned off beats "Allow". */
export function allows(d: AgentData, s: Session, v: 'deny' | 'once' | 'always'): boolean {
  const need = SCRIPTS[s.project][s.i]?.need
  const now = eff(d, s)
  return v !== 'deny' && !!need && now.read === 'allow' && now[key(need.cat)] !== 'off' && d.share[s.agent]
}

/** A second answer, or one for a session that is not waiting, changes nothing. */
export function answer(d: AgentData, s: Session, v: 'deny' | 'once' | 'always'): Session {
  const need = SCRIPTS[s.project][s.i]?.need
  if (s.phase !== 'waiting' || !s.req || !need) return s
  const yes = allows(d, s, v)
  const how = v === 'deny' ? 'denied by you' : !yes ? 'denied: a limit or the sharing setting now forbids it' : v === 'always' ? 'allowed by you for this session' : 'allowed once by you'
  return apply(yes && v === 'always' ? { ...s, grants: { ...s.grants, [need.cat]: true } } : s, need, yes, how)
}

export const canAllow = (d: AgentData, s: Session): boolean => s.phase === 'blocked' && (s.block === 'read' || s.block === 'edit') && d.limits[s.agent]?.[s.block] !== 'off'

/** null when the way out is not allowed. */
export function unblock(d: AgentData, s: Session, how: 'allow' | 'ro' | 'continue'): Session | null {
  const b = s.block
  if (s.phase !== 'blocked' || !b) return null
  const go = { phase: 'working' as const, block: undefined }
  if (how === 'allow') {
    if (!canAllow(d, s) || (b !== 'read' && b !== 'edit')) return null
    const word = b === 'read' ? 'Reading' : 'Editing'
    return note({ ...s, ...go, perms: { ...s.perms, [b]: 'allow' }, profile: 'custom', log: [...s.log, [`${word} allowed by you for this session.`, 'ok']] }, `You allowed ${word.toLowerCase()}`)
  }
  if (how === 'ro') return b === 'edit' ? note({ ...s, ...go, ro: true, log: [...s.log, ['Continuing read-only: you get a written plan.', 'warn']] }, 'Continuing read-only') : null
  if ((b !== 'auth' && b !== 'share') || d.st[s.agent] !== 'ready' || (b === 'share' && !d.share[s.agent])) return null
  return note({ ...s, ...go, log: [...s.log, [b === 'auth' ? 'Signed in again. Continuing.' : 'Sending to the provider is on again. Continuing.', 'ok']] }, 'Continued')
}

export const stopped = (s: Session, op: string, line: string, did = op): Session => note({ ...s, phase: 'stopped', req: null, op, log: [...s.log, ['', ''], [line, 'warn']] }, did)

/** An added instruction is only noted: the script does not change. */
export const said = (s: Session, text: string): Session => note({ ...s, log: [...s.log, [`› ${text}`, 'task'], ['  noted. This sample session keeps following its prepared script.', 'dim']] }, 'You added an instruction')

// ---- stored sessions: validated, and nothing that was running comes back running ----
const isChange = (c: unknown): c is Change => {
  const r = obj(c)
  return typeof r.path === 'string' && ['A', 'M', 'D'].includes(r.st as string) && typeof r.add === 'number' && typeof r.del === 'number' && Array.isArray(r.diff) && r.diff.every((l) => Array.isArray(l) && ['+', '-', ' '].includes(l[0]) && typeof l[1] === 'string')
}

export function parseSession(v: unknown): Session | null {
  const r = obj(v)
  const agent = pick(AGENT_IDS, r.agent, null)
  const project = pick(PROJECT_IDS, r.project, null)
  const phase = pick(PHASES, r.phase, null)
  if (!agent || !project || !phase || !str(r.id) || looksSecret(str(r.name)) || looksSecret(str(r.task))) return null
  const P = PROJECTS[project]
  const perms = obj(r.perms)
  const flags = obj(r.flags)
  const block = pick(BLOCKS, r.block, undefined)
  const steps = SCRIPTS[project].length
  const i = typeof r.i === 'number' && Number.isFinite(r.i) ? Math.min(Math.max(Math.trunc(r.i), 0), steps) : 0
  const log = Array.isArray(r.log) ? r.log.filter((l) => Array.isArray(l) && typeof l[0] === 'string' && CLASSES.includes(l[1])) as Session['log'] : []
  const activity = Array.isArray(r.activity) ? r.activity.filter((l) => Array.isArray(l) && typeof l[0] === 'string' && typeof l[1] === 'string') as Session['activity'] : []
  const s: Session = {
    id: str(r.id), agent, project, dir: str(r.dir) === P.dir || str(r.dir).startsWith(`${P.dir}/`) ? str(r.dir) : P.dir, name: str(r.name), task: str(r.task), profile: pick(Object.keys(PROFILES) as ProfileId[], r.profile, 'developer'),
    perms: Object.fromEntries(PERM_KEYS.map((k) => [k, pick(levelsFor(k), perms[k], PROFILES.developer.perms![k])])) as Perms,
    context: Array.isArray(r.context) ? r.context.filter((c): c is string => typeof c === 'string') : [], grants: {}, // consent is never read back from storage
   
    flags: Object.fromEntries((['tested', 'covered'] as const).filter((f) => typeof flags[f] === 'boolean').map((f) => [f, flags[f]])), phase, block, i, req: null, ro: r.ro === true,
    changes: Array.isArray(r.changes) ? r.changes.filter(isChange) : [], read: Array.isArray(r.read) ? r.read.filter((c): c is string => typeof c === 'string') : [], log, activity,
    started: str(r.started), mins: typeof r.mins === 'number' && Number.isFinite(r.mins) ? Math.max(0, Math.trunc(r.mins)) : 0, last: str(r.last), op: str(r.op), sample: r.sample === true,
  }
  // A request is never read back: what was waiting or working stopped with the desktop session.
  if (phase === 'working' || phase === 'waiting' || (phase === 'blocked' && (!block || !s.sample))) return { ...s, phase: 'stopped', block: undefined, op: 'Stopped when the desktop session ended', log: [...log, ['Stopped: you signed out or restarted.', 'warn']] }
  return s
}

export function parseSessions(v: unknown): Session[] | null {
  if (!Array.isArray(v)) return null
  const seen = new Set<string>()
  return v.map(parseSession).filter((s): s is Session => !!s && !seen.has(s.id) && !!seen.add(s.id))
}

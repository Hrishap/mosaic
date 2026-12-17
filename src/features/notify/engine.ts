export type Type = 'info' | 'success' | 'warning' | 'error' | 'task' | 'approval' | 'system'
export type Priority = 'critical' | 'important' | 'normal' | 'background'
export type AppKey = 'system' | 'calendar' | 'terminal' | 'browser' | 'downloads' | 'software' | 'ai' | 'agent'
export const APP_KEYS: readonly AppKey[] = ['system', 'calendar', 'terminal', 'browser', 'downloads', 'software', 'ai', 'agent']
export type Snooze = '' | 'moment' | 'hour' | 'tomorrow'
// Where a note leads. 'hub' belongs to a later phase: opening it says so.
export type Dest = { app?: 'code' | 'web' | 'term' | 'files' | 'notes' | 'pdf' | 'ledger' | 'settings' | 'safe' | 'hub' | 'memory' | 'agent' | 'room'; session?: string; room?: string; task?: string; tab?: string; file?: string; layer?: 'command'; ai?: string; store?: string; quick?: string; sheet?: string }
export type Note = {
  id: string; order: number; app: AppKey; type: Type; priority: Priority; time: string; read: boolean
  title: string; body: string; detail: string; action: string; dest: Dest; canSnooze: boolean
  resolved?: string; held?: boolean; snooze?: Snooze; away?: boolean
}
export type AppRule = { on?: boolean; banner?: boolean; sound?: boolean; lock?: boolean }
export type Rules = {
  on: boolean; banners: boolean; sound: boolean; previews: boolean; keep: 'temp' | 'until'; group: 'app' | 'priority' | 'time'
  apps: Partial<Record<AppKey, AppRule>>; important: boolean; allow: Partial<Record<AppKey, boolean>>
  quiet: { on: boolean; from: number; to: number }
}
export const DEFAULT_RULES: Rules = { on: true, banners: true, sound: true, previews: true, keep: 'temp', group: 'app', apps: {}, important: true, allow: { calendar: true }, quiet: { on: false, from: 22, to: 7 } }
export const CAP = 40
export const BANNERS = 3
export const BANNER_MS = 7000
export const SNOOZE_MS = 8000

export const isAsk = (n: Pick<Note, 'type' | 'resolved'>) => n.type === 'approval' && !n.resolved
export const canSnooze = (n: Pick<Note, 'type' | 'priority'>) => !(n.type === 'approval' || n.type === 'error' || n.priority === 'critical')
/** Whether a quiet period covers this hour. A period that wraps midnight (22 to 7) covers the late and the early hours. */
export function quietNow(r: Rules, hour: number): boolean {
  const q = r.quiet
  if (!q.on || q.from === q.to) return false
  return q.from < q.to ? hour >= q.from && hour < q.to : hour >= q.from || hour < q.to
}
/** Focus and quiet hours hold a note back from banners. They never hold an approval, an error or a critical note. */
export function held(n: Pick<Note, 'app' | 'type' | 'priority'>, r: Rules, focusOn: boolean, quiet: boolean): boolean {
  if (!focusOn && !quiet) return false
  if (n.type === 'approval' || n.type === 'error' || n.priority === 'critical') return false
  if (r.allow[n.app]) return false
  return !(r.important && n.app === 'system' && n.priority === 'important')
}
export const add = (list: Note[], n: Note, cap = CAP): Note[] => [n, ...list.filter((x) => x.id !== n.id)].slice(0, cap)
/** Clears the given ids. An unanswered approval is never cleared. */
export function clear(list: Note[], ids: string[]): { list: Note[]; trash: Note[]; kept: boolean } {
  const pick = (n: Note) => !n.snooze && ids.includes(n.id)
  const trash = list.filter((n) => pick(n) && !isAsk(n))
  return { list: list.filter((n) => !trash.includes(n)), trash, kept: list.some((n) => pick(n) && isAsk(n)) }
}
export const restore = (list: Note[], trash: Note[]): Note[] => [...list, ...trash.filter((t) => !list.some((n) => n.id === t.id))].sort((a, b) => b.order - a.order)
export const live = (list: Note[]) => list.filter((n) => !n.snooze)
export const unread = (list: Note[]) => live(list).filter((n) => !n.read).length
const RANK: Record<Priority, number> = { critical: 0, important: 1, normal: 2, background: 3 }
const byRank = (a: Note, b: Note) => RANK[a.priority] - RANK[b.priority] || b.order - a.order

export type Section = { key: string; name: string; app?: AppKey; items: Note[]; closed?: boolean; limit?: number; tone?: 'red' | 'amb' }
/** The three groupings of the centre. Snoozed notes are not part of any of them. */
export function sections(list: Note[], group: Rules['group']): Section[] {
  const l = live(list)
  if (group === 'priority') return (['critical', 'important', 'normal', 'background'] as const).map((k) => ({ key: `p-${k}`, name: k[0].toUpperCase() + k.slice(1), items: l.filter((n) => n.priority === k).sort(byRank), closed: k === 'background', tone: k === 'critical' ? ('red' as const) : undefined })).filter((s) => s.items.length)
  if (group === 'time') return [{ key: 'all', name: 'Newest first', items: [...l].sort((a, b) => b.order - a.order) }].filter((s) => s.items.length)
  const top = l.filter((n) => n.priority === 'critical' || isAsk(n)).sort(byRank)
  const rest = l.filter((n) => !top.includes(n) && n.priority !== 'background')
  const out: Section[] = top.length ? [{ key: 'needs', name: 'Needs you', items: top, tone: 'amb' }] : []
  for (const app of [...new Set([...rest].sort(byRank).map((n) => n.app))]) out.push({ key: `a-${app}`, name: app, app, items: rest.filter((n) => n.app === app).sort((a, b) => b.order - a.order), limit: 1 })
  const bg = l.filter((n) => !top.includes(n) && n.priority === 'background').sort(byRank)
  if (bg.length) out.push({ key: 'bg', name: 'Background', items: bg, closed: true })
  return out
}

export type LockRow = { app: AppKey | null; apps: AppKey[]; count: number; ask: boolean; warn: boolean; titles: string[] }
/** What the lock screen may list: unread, not snoozed, from apps allowed there. Approvals first, five rows at most. */
export function lockRows(list: Note[], r: Rules): LockRow[] {
  if (!r.on) return []
  const items = live(list).filter((n) => !n.read && r.apps[n.app]?.lock !== false && r.apps[n.app]?.on !== false).sort((a, b) => Number(isAsk(b)) - Number(isAsk(a)) || b.order - a.order)
  const rows: LockRow[] = [...new Set(items.map((n) => n.app))].map((app) => {
    const mine = items.filter((n) => n.app === app), ask = mine.some(isAsk)
    return { app, apps: [app], count: mine.length, ask, warn: ask || mine.some((n) => n.type === 'warning' || n.priority === 'critical' || n.app === 'calendar'), titles: mine.map((n) => n.title) }
  })
  if (rows.length <= 5) return rows
  const rest = rows.slice(4)
  return [...rows.slice(0, 4), { app: null, apps: rest.flatMap((x) => x.apps), count: rest.reduce((m, x) => m + x.count, 0), ask: rest.some((x) => x.ask), warn: false, titles: [] }]
}

const TYPES: readonly Type[] = ['info', 'success', 'warning', 'error', 'task', 'approval', 'system']
const PRIOS: readonly Priority[] = ['critical', 'important', 'normal', 'background']
const str = (v: unknown, d = '') => (typeof v === 'string' ? v : d)
function cleanNote(v: unknown): Note | null {
  if (typeof v !== 'object' || v === null) return null
  const o = v as Record<string, unknown>
  if (typeof o.id !== 'string' || !APP_KEYS.includes(o.app as AppKey) || !TYPES.includes(o.type as Type) || !PRIOS.includes(o.priority as Priority) || typeof o.order !== 'number') return null
  const d = typeof o.dest === 'object' && o.dest !== null ? (o.dest as Dest) : {}
  const text = (v: unknown) => (typeof v === 'string' ? v : undefined)
  const type = o.type as Type, priority = o.priority as Priority
  const snooze = o.snooze === 'hour' || o.snooze === 'tomorrow' ? o.snooze : '' // a "moment" snooze does not survive a reload
  return { id: o.id, order: o.order, app: o.app as AppKey, type, priority, time: str(o.time, '14:20'), read: o.read === true, title: str(o.title), body: str(o.body), detail: str(o.detail), action: str(o.action), dest: { app: d.app, layer: d.layer, ai: d.ai, store: d.store, quick: d.quick, sheet: d.sheet, session: text(d.session), room: text(d.room), task: text(d.task), tab: text(d.tab), file: text(d.file) }, canSnooze: canSnooze({ type, priority }), ...(typeof o.resolved === 'string' ? { resolved: o.resolved } : {}), ...(snooze ? { snooze } : {}) }
}
function cleanRules(v: unknown): Rules {
  const o = (typeof v === 'object' && v !== null ? v : {}) as Record<string, unknown>
  const b = (k: string, d: boolean) => (typeof o[k] === 'boolean' ? (o[k] as boolean) : d)
  const rec = (x: unknown): Record<string, unknown> => (typeof x === 'object' && x !== null ? (x as Record<string, unknown>) : {})
  const apps: Rules['apps'] = {}, allow: Rules['allow'] = {}
  for (const k of APP_KEYS) {
    const a = rec(rec(o.apps)[k])
    const r: AppRule = {}
    for (const f of ['on', 'banner', 'sound', 'lock'] as const) if (typeof a[f] === 'boolean') r[f] = a[f] as boolean
    if (Object.keys(r).length) apps[k] = r
    if (rec(o.allow)[k] === true) allow[k] = true
  }
  const q = rec(o.quiet), hr = (x: unknown, d: number) => (typeof x === 'number' && Number.isInteger(x) && x >= 0 && x <= 23 ? x : d)
  return {
    on: b('on', true), banners: b('banners', true), sound: b('sound', true), previews: b('previews', true),
    keep: o.keep === 'until' ? 'until' : 'temp', group: o.group === 'priority' || o.group === 'time' ? o.group : 'app',
    apps, important: b('important', true), allow: 'allow' in o ? allow : DEFAULT_RULES.allow,
    quiet: { on: q.on === true, from: hr(q.from, 22), to: hr(q.to, 7) },
  }
}
export type Saved = { list: Note[]; seq: number; rules: Rules }
/** Stored data is untrusted: anything wrong gives null (the caller uses its defaults); only known fields are ever read back. */
export function parseNotify(raw: string | null): Saved | null {
  if (raw === null) return null
  let data: unknown
  try { data = JSON.parse(raw) } catch { return null }
  if (typeof data !== 'object' || data === null || (data as { v?: unknown }).v !== 1) return null
  const o = data as Record<string, unknown>
  if (!Array.isArray(o.list)) return null
  const seen = new Set<string>(), list: Note[] = []
  for (const x of o.list.slice(0, CAP)) { const n = cleanNote(x); if (n && !seen.has(n.id)) { seen.add(n.id); list.push(n) } }
  const max = list.reduce((m, n) => Math.max(m, n.order), 200)
  return { list, seq: typeof o.seq === 'number' && o.seq >= max ? o.seq : max, rules: cleanRules(o.rules) }
}
export const serializeNotify = (s: Saved): string => JSON.stringify({ v: 1, list: s.list.map(({ held: _h, away: _a, ...n }) => n), seq: s.seq, rules: s.rules }) // eslint-disable-line @typescript-eslint/no-unused-vars

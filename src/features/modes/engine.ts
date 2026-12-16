// Pure Adaptive Modes rules, ported from design/source/Desktop.dc.html (modePlan, modeCheck, modeHintFor, modeMemoryOf).
// No store is imported: the caller passes a World snapshot.
import { AGENT_IDS, type AgentId } from '../agents/engine'
import { APPS } from '../notify/fixtures'
import type { AppKey, Rules } from '../notify/engine'
import type { SpaceId } from '../../shell/fixtures'
import type { Win } from '../../shell/types'
import { FILES } from '../memory/fixtures'
import { defaultData, LAYOUTS, modeBase, ROLES, seeds, SPACES, type Layout, type LayoutWin, type Mode, type ModesData, type Slot } from './fixtures'

export { defaultData, LAYOUTS, ROLES, SPACES }
export type { AppKey, Layout, LayoutWin, Mode, ModesData }

export type Remembered = {
  when: string; space: SpaceId; wins: Win[]
  cfg: { allow: Partial<Record<AppKey, boolean>>; sound: Mode['sound']; previews: Mode['previews']; focus: Mode['focus']; focusMin: number; layout: string }
}
export type Snap = { current: SpaceId; sets: Record<SpaceId, Win[]>; focus: boolean; focusMin: number; rules: Rules; muted: AppKey[] }
export type World = {
  current: SpaceId; sets: Record<SpaceId, Win[]>
  installed: (app: string) => boolean; folderOk: (path: string) => boolean
  appName: (app: string) => string; collName: (id: string) => string | undefined
  agents: { def: AgentId; name: (id: AgentId) => string; ready: (id: AgentId) => boolean; busy: AgentId[] }
  spaces?: typeof SPACES; display: boolean; rules: Rules; focus: boolean; focusMin: number; brk: number; notifyOn: boolean
}
export type Item = { key: string; kind: 'space' | 'open' | 'layout' | 'doc' | 'setting'; title: string; detail: string; step: 1 | 2 | 3 | 4; op: unknown; on: boolean }
export type Blocked = { title: string; detail: string; label: string; act: 'edit' | 'store' | 'memory' | 'hub'; v: unknown }
export type Note = { tone: 'amb' | 'mint'; title: string; detail: string; label: string; act: 'notePrefs' | 'important' | 'display' | 'allowAgent' | ''; v: null }
export type Plan = { mode: Mode; target: SpaceId; items: Item[]; blocked: Blocked[]; notes: Note[]; already: string[]; hidden: string[]; fromMem: boolean; layout: Layout | null }
export type Hint = { key: string; mode: string; title: string; why: string }

const NAME_MAX = 40
// The agents a mode may prefer: Antigravity cannot be the default in this prototype.
const MODE_AGENTS: readonly Mode['agent'][] = AGENT_IDS.filter((a) => a !== 'agy')
const APP_KEYS = Object.keys(APPS) as AppKey[]

export const layoutOf = (mode: Mode, id: string): Layout | null => mode.saved.find((x) => x.id === id) ?? LAYOUTS[id] ?? null
const low = (role: string) => { const n = ROLES[role]?.name ?? role; return /^[A-Z]{2}/.test(n) ? n : n.charAt(0).toLowerCase() + n.slice(1) }
const same = (a: Record<string, boolean | undefined>, b: Record<string, boolean | undefined>) => { const k = (o: Record<string, boolean | undefined>) => Object.keys(o).filter((x) => o[x]).sort().join(); return k(a) === k(b) }
export const allowText = (allow: Partial<Record<AppKey, boolean>>): string => {
  const names = APP_KEYS.filter((k) => allow[k]).map((k) => APPS[k].name)
  return !names.length ? 'nothing' : names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

/** The changes a switch would make, from the world as it is now. Nothing is changed here. */
export function plan(d: ModesData, w: World, id: string, source: 'config' | 'memory', skip: Record<string, boolean>, layoutId?: string | null): Plan | null {
  const base = d.list.find((x) => x.id === id)
  if (!base) return null
  const mem = d.memory[id], fromMem = source === 'memory' && !!mem
  const mode: Mode = { ...base, ...(fromMem ? mem.cfg : {}) }
  if (skip['+agent']) mode.allow = { ...mode.allow, agent: true } // "Let agent approvals through"
  const items: Item[] = [], blocked: Blocked[] = [], notes: Note[] = [], already: string[] = [], sk = skip
  const add = (key: string, kind: Item['kind'], title: string, detail: string, step: Item['step'], op: unknown) => items.push({ key, kind, title, detail, step, op, on: !sk[key] })
  const block = (title: string, detail: string, label: string, act: Blocked['act'], v: unknown = null) => blocked.push({ title, detail, label, act, v })
  const spaces = w.spaces ?? SPACES
  const wantSpace = fromMem ? mem.space : mode.space, sp = spaces[wantSpace]
  if (wantSpace && sp && !sp.ok) block(`Workspace not available: ${sp.name}`, `${sp.note} Your current workspace stays. Connect the drive or pick another workspace.`, 'Choose a workspace', 'edit', { id, step: 2 })
  else if (wantSpace && sp && (fromMem || mode.switchSpace) && wantSpace !== w.current) {
    add('space', 'space', `Switch to the ${sp.name} workspace`, 'The workspace you are in stays exactly as it is.', 2, { v: wantSpace })
    if (sp.note) notes.push({ tone: 'amb', title: 'Workspace opens with something missing', detail: sp.note, label: '', act: '', v: null })
  }
  const target = (items.some((i) => i.key === 'space' && i.on) ? wantSpace : w.current) as SpaceId
  const wins = (w.sets[target] ?? []).filter((x) => w.installed(x.app)), openNow = wins.map((x) => String(x.app)), will = new Set(openNow)
  const wanted = fromMem
    ? mem.wins.filter((x) => !x.min).map((x) => ({ app: String(x.app), role: '' }))
    : Object.keys(mode.roles).filter((r) => mode.open[r] && mode.roles[r]).map((r) => ({ app: mode.roles[r], role: r }))
  const lead = fromMem ? null : layoutOf(mode, layoutId || mode.layout)
  if (lead?.slots.length) { const r = lead.slots[0][0]; if (mode.roles[r] && !wanted.some((x) => x.app === mode.roles[r])) wanted.push({ app: mode.roles[r], role: r }) }
  const seen = new Set<string>()
  for (const { app, role } of wanted) {
    if (seen.has(app)) continue
    seen.add(app)
    const name = w.appName(app)
    if (!w.installed(app)) { block(`${name} is not installed`, `${role ? `This mode uses it as ${low(role)}. ` : 'It was part of this mode last time. '}MOSAIC does not swap in a different app.`, 'Open in Software Center', 'store', app); continue }
    if (openNow.includes(app)) { already.push(name); continue }
    add(`open:${app}`, 'open', `Open ${name}`, role ? ROLES[role].name : 'Open when you left this mode', 1, { v: app })
    if (!sk[`open:${app}`]) will.add(app)
  }
  for (const docId of mode.docs) {
    const rec = FILES.find((x) => x.id === docId)
    if (!rec) continue
    if (!w.folderOk(rec.path)) { block(`Cannot open ${rec.name}`, 'Its folder is not an approved, searchable source. A mode never adds access.', 'Review in Memory', 'memory', 'sources'); continue }
    const app = rec.app && rec.app !== 'viewer' ? rec.app : 'viewer'
    add(`doc:${docId}`, 'doc', `Open ${rec.name}`, `Document from ${rec.path.slice(0, rec.path.lastIndexOf('/'))}`, 4, { v: app, doc: docId, note: rec.note ?? '' })
    if (!sk[`doc:${docId}`]) will.add(app)
  }
  let hidden: string[] = [], layout: Layout | null = null
  if (fromMem) {
    const put = mem.wins.filter((x) => will.has(String(x.app)))
    const moved = put.some((x) => { const now = wins.find((q) => q.app === x.app); return !now || now.x !== x.x || now.y !== x.y || now.w !== x.w || now.h !== x.h || now.min !== x.min })
    if (put.length && moved) add('layout', 'layout', `Put windows back as you left them at ${mem.when}`, put.map((x) => w.appName(String(x.app)) + (x.min ? ' (minimised)' : '')).join(', '), 2, { wins: put, name: '' })
  } else {
    layout = layoutOf(mode, layoutId || mode.layout)
    if (!layout) block('This mode has no window layout yet', 'Windows stay where they are. Pick a layout to have this mode arrange them.', 'Choose a layout', 'edit', { id, step: 2 })
    else {
      const place: LayoutWin[] = [], empty: string[] = [], used = new Set<string>()
      if (layout.wins) for (const x of layout.wins) { empty.push(...(will.has(x.app) ? [] : [`${w.appName(x.app)} (${w.installed(x.app) ? 'not being opened' : 'not installed'})`])); if (will.has(x.app)) place.push(x) }
      else for (const [role, x, y, wd, h, z] of layout.slots as Slot[]) {
        const app = mode.roles[role]
        if (!app) empty.push(`${low(role)} (no app chosen)`)
        else if (!w.installed(app)) empty.push(`${w.appName(app)} (not installed)`)
        else if (!will.has(app)) empty.push(`${w.appName(app)} (not being opened)`)
        else if (used.has(app)) empty.push(`${low(role)} (same window as another slot)`)
        else { used.add(app); place.push({ app, x, y, w: wd, h, z, min: false }) }
      }
      const docApps = items.filter((i) => i.on && i.key.startsWith('doc:') && !place.some((q) => q.app === (i.op as { v: string }).v)).map((i) => (i.op as { v: string }).v)
      hidden = [...will].filter((a) => !place.some((q) => q.app === a) && !docApps.includes(a) && !wins.find((x) => x.app === a)?.min && a !== 'modes').map((a) => w.appName(a))
      if (!place.length) block(`The ${layout.name} layout has nothing to place`, 'Open at least one of its apps, or pick another layout.', 'Choose a layout', 'edit', { id, step: 2 })
      else add('layout', 'layout', `Apply the ${layout.name} layout`, `Moves ${place.map((q) => w.appName(q.app)).join(', ')}.${hidden.length ? ` Minimises ${hidden.join(', ')}.` : ''}${empty.length ? ` Left empty: ${empty.join(', ')}.` : ''}`, 2, { wins: place, keep: docApps, name: layout.name, presenting: layout.presenting ? hidden : null })
    }
  }
  const layoutOn = items.some((i) => i.key === 'layout' && i.on)
  if (mode.projectDir && !w.folderOk(mode.projectDir)) block(`Folder not accessible: ${mode.projectDir}`, mode.projectDir.startsWith('/media') ? 'The drive is not connected. Connect it, or choose another project folder.' : 'It is not an approved folder. Allow it in Memory only if you want to.', 'Review in Memory', 'memory', 'sources')
  const term = mode.roles.terminal
  if (mode.termDir && term && will.has(term) && d.term[target] !== mode.termDir) add('term', 'setting', `Start the terminal in ${mode.termDir}`, 'Applies to the terminal title in this demo. Running commands are not interrupted.', 2, { v: mode.termDir, space: target })
  const br = mode.roles.browser
  if (mode.webUrl && br && will.has(br) && d.web[target] !== mode.webUrl) add('web', 'setting', `Point the browser at ${mode.webUrl}`, 'Sample address. Other tabs are kept.', 2, { v: mode.webUrl, space: target })
  const r = w.rules
  if (!same(mode.allow, r.allow)) add('allow', 'setting', `During Focus, let through: ${allowText(mode.allow)}`, `Now: ${allowText(r.allow)}. Important system and security alerts follow your own setting and are not changed by modes.`, 3, { v: { ...mode.allow } })
  const wantMute = mode.sound === 'allowed' ? APP_KEYS.filter((k) => k !== 'system' && !mode.allow[k]) : []
  if (mode.sound === 'silent' && r.sound) add('sound', 'setting', 'Silence notification sounds', 'Banners still follow your rules. Media and meeting audio are not changed.', 3, { v: 'silent' })
  else if (mode.sound !== 'silent' && (d.silenced || wantMute.join() !== d.muted.join())) add('sound', 'setting', mode.sound === 'allowed' ? 'Mute sounds from other sources' : 'Restore sounds the last mode muted', mode.sound === 'allowed' ? `Silent: ${wantMute.map((k) => APPS[k].name).join(', ') || 'nothing'}.` : 'Your own sound choices come back.', 3, { v: mode.sound, mute: wantMute })
  if (mode.previews === 'hide' && r.previews) add('previews', 'setting', 'Hide notification previews', 'Banners show only the app name until you open them.', 3, { v: false, by: true })
  else if ((mode.previews === 'show' && !r.previews) || (mode.previews === 'keep' && d.hid && !r.previews)) add('previews', 'setting', 'Show notification previews again', 'Banners show message text.', 3, { v: true, by: false })
  if (mode.focus === 'on' && (!w.focus || w.focusMin !== mode.focusMin)) add('focus', 'setting', `Start Focus for ${mode.focusMin} minutes`, 'Turns Do Not Disturb on. It never blocks an app, and you can end it at any time.', 3, { v: true, min: mode.focusMin })
  else if (w.focus && (mode.focus === 'off' || (mode.focus === 'keep' && d.startedFocus))) add('focus', 'setting', 'End Focus', mode.focus === 'off' ? 'This mode runs without Do Not Disturb.' : 'The last mode started it.', 3, { v: false })
  if (mode.breakEvery !== w.brk) add('break', 'setting', mode.breakEvery ? `Remind me to take a break every ${mode.breakEvery} minutes` : 'Turn break reminders off', 'A reminder only. Nothing pauses or locks.', 3, { v: mode.breakEvery })
  const ag = w.agents
  if (mode.agent && ag.def !== mode.agent) {
    if (!ag.ready(mode.agent)) block(`${ag.name(mode.agent)} is not set up`, 'It cannot be made the default yet. Nothing is installed or signed in for you.', 'Open Agent Hub', 'hub', mode.agent)
    else add('agent', 'setting', `Make ${ag.name(mode.agent)} the default agent`, 'Nothing is started and nothing is sent to its provider.', 4, { v: mode.agent })
  }
  if (mode.colls.join() !== d.coll.join()) { const names = mode.colls.map(w.collName).filter(Boolean); add('colls', 'setting', names.length ? `Highlight in Memory: ${names.join(', ')}` : 'Clear Memory highlights', 'Highlighting only. No folder permission changes.', 4, { v: [...mode.colls] }) }
  if (ag.busy.length) {
    const has = (k: string) => items.find((i) => i.on && i.key === k)
    const focus = has('focus'), held = (focus ? !!(focus.op as { v: boolean }).v : w.focus) && !(has('allow') ? mode.allow : r.allow).agent
    notes.push({ tone: held ? 'amb' : 'mint', title: `${ag.busy.map(ag.name).join(', ')}${ag.busy.length === 1 ? ' is' : ' are'} still at work`, detail: `The session keeps running through the switch.${held ? ' With these choices its approval requests would be held during Focus.' : ' Its approval requests still reach you.'}`, label: held ? 'Let agent approvals through' : '', act: 'allowAgent', v: null })
  }
  if (!w.notifyOn) notes.push({ tone: 'amb', title: 'Conflict: notifications are turned off', detail: 'Your system setting wins, so this mode’s allow list has no effect.', label: 'Open notification settings', act: 'notePrefs', v: null })
  if (!r.important) notes.push({ tone: 'amb', title: 'Conflict: important system alerts are held', detail: 'You turned this off in Notification settings. A mode will not change it silently.', label: 'Deliver them again', act: 'important', v: null })
  if ((mode.display === 'external' || layout?.display === 'external') && !w.display) notes.push({ tone: 'amb', title: 'External display not connected', detail: 'This layout was saved for a second screen. It will use this screen, and the saved layout is kept.', label: 'Simulate connecting it', act: 'display', v: null })
  if (openNow.includes('notes')) notes.push({ tone: 'mint', title: 'Notes has unsaved text (sample)', detail: `${hidden.includes(w.appName('notes')) && layoutOn ? 'Notes will be minimised, not closed. ' : ''}Nothing is closed, so the text stays.`, label: '', act: '', v: null })
  return { mode: base, target, items, blocked, notes, already, hidden: layoutOn ? hidden : [], fromMem, layout }
}

/** '' when the draft may be saved, otherwise the reason. */
export function check(d: ModesData, draft: Mode): string {
  const name = draft.name.trim()
  if (!name) return 'Give the mode a name.'
  if (name.length > NAME_MAX) return `Use ${NAME_MAX} characters or fewer.`
  if (d.list.some((x) => x.id !== draft.id && x.name.toLowerCase() === name.toLowerCase()) || ['quiet', 'no mode'].includes(name.toLowerCase())) return 'Another mode already uses that name.'
  return ''
}

const HINTS: Record<string, [string, string, string]> = {
  dev: ['developer', 'You’re opening your DevPulse workspace.', 'It is a development workspace.'],
  study: ['study', 'You’re opening your Thesis workspace.', 'It is your study workspace.'],
  reel: ['creator', 'You’re opening your Demo reel workspace.', 'It is a creator workspace.'],
  meet: ['meeting', 'A meeting starts in 5 minutes.', 'Sample calendar event “API review” at 15:00.'],
}
export const hintFor = (space: string): Hint | null => { const h = Object.hasOwn(HINTS, space) ? HINTS[space] : null; return h ? { key: space, mode: h[0], title: h[1], why: h[2] } : null }

/** What a mode left behind when it was switched away from: its windows and notification choices. */
export function memoryOf(mode: Mode, snap: Snap): Remembered {
  const r = snap.rules
  return {
    when: '14:20', space: snap.current, wins: (snap.sets[snap.current] ?? []).filter((x) => String(x.app) !== 'modes').map((x) => ({ ...x })),
    cfg: { allow: { ...r.allow }, sound: r.sound === false ? 'silent' : APP_KEYS.some((k) => k !== 'system' && snap.muted.includes(k)) ? 'allowed' : 'keep', previews: r.previews ? 'keep' : 'hide', focus: snap.focus ? 'on' : 'off', focusMin: snap.focusMin, layout: mode.layout },
  }
}

/* ---------- storage ---------- */

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown, or = ''): string => (typeof v === 'string' ? v : or)
const num = (v: unknown, or: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : or)
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
const oneOf = <T extends string>(list: readonly T[], v: unknown, or: NoInfer<T>): T => (list.find((x) => x === v) ?? or)
const flags = (v: unknown): Record<string, boolean> => Object.fromEntries(Object.entries(isRec(v) ? v : {}).filter((e): e is [string, boolean] => e[1] === true))
const CREDENTIALS = /(\.ssh|\.gnupg|\.aws|keyring|password)/i
const safePath = (p: string) => !p.split('/').some((s) => s === '..') && !CREDENTIALS.test(p)

function readMode(x: unknown): Mode | null {
  if (!isRec(x) || typeof x.id !== 'string' || typeof x.name !== 'string' || !x.name.trim() || x.name.length > NAME_MAX) return null
  const space = str(x.space), dirs = [str(x.projectDir), str(x.termDir), str(x.outDir)]
  if ((space && !Object.hasOwn(SPACES, space)) || !dirs.every(safePath)) return null
  const roles = Object.fromEntries(Object.entries(isRec(x.roles) ? x.roles : {}).filter((e): e is [string, string] => Object.hasOwn(ROLES, e[0]) && typeof e[1] === 'string'))
  const saved: Mode['saved'] = []
  if (Array.isArray(x.saved)) for (const s of x.saved) if (isRec(s) && typeof s.id === 'string' && typeof s.name === 'string' && Array.isArray(s.slots)) saved.push(s as Mode['saved'][number])
  return modeBase(x.id, x.name, str(x.desc), str(x.icon, 'spark'), {
    custom: x.custom === true, roles, open: flags(x.open), space, switchSpace: x.switchSpace === true, projectDir: dirs[0], termDir: dirs[1], outDir: dirs[2], webUrl: str(x.webUrl), docsUrl: str(x.docsUrl), tabs: str(x.tabs),
    layouts: strs(x.layouts), layout: str(x.layout), saved, display: oneOf(['here', 'external'] as const, x.display, 'here'), allow: Object.fromEntries(Object.entries(flags(x.allow)).filter(([k]) => APP_KEYS.some((a) => a === k))),
    sound: oneOf(['keep', 'silent', 'allowed'] as const, x.sound, 'keep'), previews: oneOf(['keep', 'hide', 'show'] as const, x.previews, 'keep'), focus: oneOf(['keep', 'on', 'off'] as const, x.focus, 'keep'),
    agent: oneOf(MODE_AGENTS, x.agent, '' as Mode['agent']), focusMin: num(x.focusMin, 50), breakEvery: num(x.breakEvery, 0), colls: strs(x.colls), docs: strs(x.docs),
  })
}

/** Stored data is untrusted: unreadable gives null (the caller uses defaults); a bad mode is dropped, the rest is kept. */
export function parseModes(raw: string | null): ModesData | null {
  if (raw === null) return null
  let data: unknown
  try { data = JSON.parse(raw) } catch { return null }
  if (!isRec(data) || data.v !== 1 || !Array.isArray(data.list) || !isRec(data.suggest)) return null
  const base = defaultData(true), list: Mode[] = []
  for (const x of data.list) { const m = readMode(x); if (m && !list.some((y) => y.id === m.id || y.name.toLowerCase() === m.name.toLowerCase())) list.push(m) }
  for (const s of seeds()) if (!s.custom && !list.some((y) => y.id === s.id)) list.push(s)
  const known = (id: unknown): id is string => typeof id === 'string' && list.some((m) => m.id === id)
  const memory: ModesData['memory'] = {}
  if (isRec(data.memory)) for (const [id, m] of Object.entries(data.memory)) if (known(id) && isRec(m) && Array.isArray(m.wins) && isRec(m.cfg) && typeof m.space === 'string') memory[id] = m as unknown as Remembered
  const rec = (v: unknown) => Object.fromEntries(Object.entries(isRec(v) ? v : {}).filter((e): e is [string, string] => typeof e[1] === 'string' && safePath(e[1])))
  const p = isRec(data.presenting) && typeof data.presenting.layout === 'string' ? { layout: data.presenting.layout, hidden: strs(data.presenting.hidden) } : null
  return {
    list, active: known(data.active) ? data.active : null, previous: known(data.previous) ? data.previous : null, recent: strs(data.recent).filter(known).slice(0, 4),
    suggest: { on: data.suggest.on !== false, never: strs(data.suggest.never) }, memory, term: rec(data.term), web: rec(data.web), brk: num(data.brk, 0), coll: strs(data.coll),
    muted: strs(data.muted).filter((k): k is AppKey => APP_KEYS.some((a) => a === k)), silenced: data.silenced === true, hid: data.hid === true, startedFocus: data.startedFocus === true,
    allowBy: str(data.allowBy), presenting: p, n: Math.max(base.n, num(data.n, base.n)),
  }
}

export const serializeModes = (d: ModesData): string => JSON.stringify({ v: 1, ...d })

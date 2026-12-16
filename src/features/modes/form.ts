// What the Modes window reads: the summary lines and the builder's steps. Pure; ported from Desktop.dc.html (modeSummary, modeForm, modeDocs, modeLayoutsFor).
import type { AgentId } from '../agents/engine'
import { APPS as NOTIFY_APPS } from '../notify/fixtures'
import type { AppKey } from '../notify/engine'
import { allowText, layoutOf, type Mode } from './engine'
import { LAYOUTS, ROLES, SPACES } from './fixtures'

export type Ctx = {
  has(app: string): boolean; name(app: string): string
  colls: { id: string; name: string; n: number; files: string[] }[]
  folders: string[]; files: { id: string; name: string; path: string; ws: string }[]
  important: boolean; display: boolean
  agentName(id: AgentId): string; agentReady(id: AgentId): boolean
}
export type Opt = { v: string | number; l: string; on?: boolean }
export type Row =
  | { t: 'text'; k: string; label: string; value: string; ph: string }
  | { t: 'select'; k: string; label: string; value: string; options: Opt[]; sub: string; link: { act: string; v: unknown; btn: string } | null }
  | { t: 'check'; k: string; label: string; on: boolean; sub: string; disabled: boolean }
  | { t: 'seg' | 'layouts'; k: string; label: string; options: Opt[]; sub: string }
  | { t: 'info'; label: string; sub: string; act: string; v: unknown; btn: string }
export type Group = { title: string; hint: string; rows: Row[] }

export const STEPS = ['Basics', 'Apps', 'Layout and workspace', 'Notifications and focus', 'Memory and documents', 'Review']
export const ICON_CHOICES: [string, string][] = [['code', 'Code'], ['book', 'Book'], ['frame', 'Frame'], ['people', 'People'], ['spark', 'Spark'], ['wave', 'Wave'], ['moon', 'Moon'], ['flag', 'Flag']]

export const layoutsFor = (d: Mode): string[] => {
  if (!d.custom) return d.layouts
  const fit = Object.keys(LAYOUTS).filter((k) => d.roles[LAYOUTS[k].slots[0][0]])
  return [...new Set([...(d.layout && LAYOUTS[d.layout] ? [d.layout] : []), ...fit])]
}
export const layoutIds = (d: Mode): string[] => [...new Set([d.layout, ...d.layouts, ...d.saved.map((x) => x.id)])].filter((id) => id && layoutOf(d, id))

export function docsOf(d: Mode, ctx: Ctx) {
  const inColl = new Set(ctx.colls.filter((c) => d.colls.includes(c.id)).flatMap((c) => c.files))
  const space = ({ dev: 'Development', study: 'Study', reel: 'Creator' } as Record<string, string>)[d.space]
  return ctx.files.filter((r) => d.docs.includes(r.id) || inColl.has(r.id) || (space && r.ws === space)).slice(0, 6)
}

export function summaryOf(d: Mode, ctx: Ctx): { k: string; v: string }[] {
  const sp = SPACES[d.space]
  const open = [...new Set(Object.keys(d.roles).filter((r) => d.open[r] && d.roles[r]).map((r) => ctx.name(d.roles[r]) + (ctx.has(d.roles[r]) ? '' : ' (not installed)')))]
  const L = layoutOf(d, d.layout)
  return [
    { k: 'Opens', v: open.join(', ') || 'Nothing' },
    { k: 'Layout', v: L ? L.name : 'None chosen yet' },
    { k: 'Workspace', v: sp ? sp.name + (sp.ok ? '' : ' · not available') + (d.switchSpace ? '' : ' · suggested, not switched') : 'Stays where you are' },
    { k: 'Gets through Focus', v: allowText(d.allow).replace('nothing', 'No app') + ', plus system alerts as you set them' },
    { k: 'Sound and previews', v: (d.sound === 'silent' ? 'Notification sounds off' : d.sound === 'allowed' ? 'Only allowed sources chime' : 'Sound unchanged') + ' · ' + (d.previews === 'hide' ? 'previews hidden' : d.previews === 'show' ? 'previews shown' : 'previews unchanged') },
    { k: 'Focus', v: d.focus === 'on' ? `${d.focusMin} minutes of Do Not Disturb${d.breakEvery ? `, break reminder every ${d.breakEvery}` : ''}` : d.focus === 'off' ? 'Off' : 'Unchanged' },
    { k: 'Default agent', v: d.agent ? ctx.agentName(d.agent) + (ctx.agentReady(d.agent) ? '' : ' (not set up)') : 'Unchanged' },
    { k: 'Memory highlights', v: d.colls.map((c) => ctx.colls.find((x) => x.id === c)?.name).filter(Boolean).join(', ') || 'None' },
  ]
}

const WHY: Partial<Record<AppKey, string>> = { terminal: 'Builds, test failures and git results', agent: 'Coding agent approvals', calendar: 'Events and meeting requests', system: 'Everyday system notices', downloads: 'Finished downloads and renders', browser: 'Page and site notices', software: 'Installs and updates', ai: 'Assistant results' }
const BASE: Record<string, string[]> = { developer: ['editor', 'terminal', 'browser', 'database', 'apitool', 'docs', 'git', 'logs'], study: ['reader', 'notes', 'browser', 'refs', 'writer'], creator: ['image', 'video', 'audio', 'design', 'three', 'files', 'browser', 'assets'], meeting: ['meeting', 'calendar', 'notes', 'slides', 'comms'] }

/** The groups of one builder step (0 to 4). Step 5 is the review. */
export function formOf(d: Mode, step: number, ctx: Ctx): Group[] {
  const groups: Group[] = []
  const G = (title: string, hint: string, rows: Row[]) => groups.push({ title, hint, rows })
  const text = (k: string, label: string, value: string, ph = ''): Row => ({ t: 'text', k, label, value, ph })
  const check = (k: string, label: string, on: boolean, sub = '', disabled = false): Row => ({ t: 'check', k, label, on, sub, disabled })
  const seg = (k: string, label: string, value: string | number, options: [string | number, string][], sub = ''): Row => ({ t: 'seg', k, label, sub, options: options.map(([v, l]) => ({ v, l, on: value === v })) })
  const info = (label: string, sub: string, act = '', v: unknown = null, btn = ''): Row => ({ t: 'info', label, sub, act, v, btn })
  if (step === 0) {
    G('Identity', 'How you will recognise it in the Spine, Quick Settings and the switcher.', [text('name', 'Mode name', d.name, 'Weekend Side Projects'), text('desc', 'Description', d.desc, 'What this mode is for'), seg('icon', 'Icon', d.icon, ICON_CHOICES)])
  } else if (step === 1) {
    const keys = BASE[d.id] ?? [...new Set([...Object.keys(d.roles), 'editor', 'terminal', 'browser', 'notes', 'reader', 'writer', 'image', 'audio', 'files', 'meeting', 'calendar', 'slides'])]
    const rows: Row[] = []
    for (const r of keys) {
      const cur = d.roles[r] ?? '', avail = ROLES[r].apps.filter(ctx.has), gone = !!cur && !ctx.has(cur)
      if (!avail.length && !gone) { const first = ROLES[r].apps[0]; rows.push(info(ROLES[r].name, first ? `None installed. ${ctx.name(first)} is available in Software Center.` : 'No installed or catalogue app offers this yet.', first ? 'store' : '', first, first ? `Find ${ctx.name(first)}` : '')); continue }
      const options: Opt[] = [{ v: '', l: 'Not used' }, ...avail.map((a) => ({ v: a, l: ctx.name(a) })), ...(gone ? [{ v: cur, l: `${ctx.name(cur)} (not installed)` }] : [])]
      rows.push({ t: 'select', k: `role:${r}`, label: ROLES[r].name, value: cur, options, sub: gone ? 'Not installed. Nothing else is used in its place.' : '', link: gone ? { act: 'store', v: cur, btn: 'Software Center' } : null })
      if (cur) rows.push(check(`open:${r}`, `Open ${ctx.name(cur)} when applying`, !!d.open[r]))
    }
    G('Preferred apps', 'Only installed apps can be chosen.', rows)
  } else if (step === 2) {
    const dirs: Opt[] = [{ v: '', l: 'None' }, ...ctx.folders.map((f) => ({ v: f, l: f })), ...(d.projectDir && !ctx.folders.includes(d.projectDir) ? [{ v: d.projectDir, l: `${d.projectDir} (not accessible)` }] : [])]
    const lay = [...layoutsFor(d), ...d.saved.map((x) => x.id)]
    const cur = d.layout ? layoutOf(d, d.layout) : null
    G('Window layout', 'Where windows go when you apply the layout change.', [
      { t: 'layouts', k: 'layout', label: 'Layout', options: [{ v: '', l: 'No layout', on: !d.layout }, ...lay.map((id) => ({ v: id, l: layoutOf(d, id)?.name ?? id, on: d.layout === id }))], sub: cur ? cur.desc : 'Windows stay where they are.' },
      info('Use the windows on screen now', 'Saves their positions as a layout of this mode. Workspace snapshots are separate and untouched.', 'capture', null, 'Save current arrangement'),
      seg('display', 'Intended display', d.display, [['here', 'This screen'], ['external', 'External display']], d.display === 'external' && !ctx.display ? 'Not connected right now.' : ''),
    ])
    G('Workspace', 'Workspaces remember your files and windows. A mode only points to one.', [
      { t: 'select', k: 'space', label: 'Preferred workspace', value: d.space, options: [{ v: '', l: 'None, stay where I am' }, ...Object.keys(SPACES).map((k) => ({ v: k, l: SPACES[k].name + (SPACES[k].ok ? '' : ' (not available)') }))], sub: '', link: null },
      check('switchSpace', 'Offer to switch to it when applying', d.switchSpace, '', !d.space),
      { t: 'select', k: 'projectDir', label: 'Project folder', value: d.projectDir, options: dirs, sub: 'Only folders you already approved.', link: null },
      ...(d.roles.terminal ? [text('termDir', 'Terminal starts in', d.termDir, '~/Projects/…')] : []),
      ...(d.roles.browser ? [text('webUrl', 'Browser destination', d.webUrl, 'Address to open')] : []),
      text('docsUrl', 'Documentation destination', d.docsUrl, 'Address or file'),
      ...(d.roles.editor ? [text('tabs', 'Preferred editor tabs', d.tabs, 'Saved here; applied only by editors that support it')] : []),
      ...(d.id === 'creator' || d.outDir ? [text('outDir', 'Output folder', d.outDir, 'Where exports go')] : []),
    ])
  } else if (step === 3) {
    G('Gets through during Focus', 'Everything else is held in Notification Center. No chat app is installed, so there is no direct-message source to allow.', [
      info('Important system and security alerts', ctx.important ? 'Delivered, as set in Notification settings. A mode cannot turn this off.' : 'You turned these off in Notification settings. A mode does not change that.', 'notePrefs', null, 'Notification settings'),
      ...(Object.keys(NOTIFY_APPS) as AppKey[]).map((k) => check(`allow:${k}`, NOTIFY_APPS[k].name, !!d.allow[k], WHY[k] ?? '')),
    ])
    G('Quiet', '', [
      seg('sound', 'Notification sound', d.sound, [['keep', 'Unchanged'], ['allowed', 'Allowed sources only'], ['silent', 'Silent']]),
      seg('previews', 'Notification previews', d.previews, [['keep', 'Unchanged'], ['show', 'Show'], ['hide', 'Hide']]),
      seg('focus', 'Focus (Do Not Disturb)', d.focus, [['keep', 'Unchanged'], ['on', 'Start'], ['off', 'End']]),
      ...(d.focus === 'on' ? [seg('focusMin', 'Focus length', d.focusMin, [[25, '25 min'], [50, '50 min'], [60, '60 min'], [90, '90 min']])] : []),
      seg('breakEvery', 'Break reminder', d.breakEvery, [[0, 'Off'], [25, 'Every 25'], [50, 'Every 50']]),
    ])
  } else if (step === 4) {
    // A preference set in Agent preferences may be outside the usual three; it still has to show as chosen.
    const agents = [...new Set<AgentId>(['claude', 'codex', 'gemini', ...(d.agent ? [d.agent] : [])])]
    G('Preferred coding agent', 'Sets the default. Modes never start an agent or send it anything.', [seg('agent', 'Default agent', d.agent, [['', 'Unchanged'], ...agents.map((a): [string, string] => [a, ctx.agentName(a) + (ctx.agentReady(a) ? '' : ' · not set up')])])])
    G('Memory', 'Highlights material you already allowed. A mode never widens access.', [
      ...ctx.colls.map((c) => check(`coll:${c.id}`, c.name, d.colls.includes(c.id), `${c.n} ${c.n === 1 ? 'item' : 'items'}`)),
      ...(ctx.colls.length ? [] : [info('No collections yet', 'Create them in Memory.', 'memory', 'context', 'Open Memory')]),
    ])
    const pick = docsOf(d, ctx)
    G('Documents to open', 'Suggested from approved folders only.', [
      ...pick.map((f) => check(`doc:${f.id}`, f.name, d.docs.includes(f.id), f.path)),
      ...d.docs.filter((x) => !ctx.files.some((r) => r.id === x)).map((x) => info(x, 'Not in an approved, searchable folder now.', 'memory', 'sources', 'Review in Memory')),
    ])
  }
  return groups
}

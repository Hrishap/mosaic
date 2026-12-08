import { CATALOG, SOFT_IDS, SOURCES, type PermKey, type SoftId, type SourceId } from './fixtures'

export type Installed = { ver: string; pin: boolean; lpin: boolean; off: Partial<Record<PermKey, boolean>>; used: string; recent: number }
export type Job = { type: 'install' | 'update'; phase: 'download' | 'install'; pct: number }
type ById<T> = Partial<Record<SoftId, T>>
export type SwData = { apps: ById<Installed>; src: Record<SourceId, boolean>; jobs: ById<Job>; fail: ById<string>; done: ById<true>; fresh: ById<true>; stale: ById<string>; tried: ById<true>; restart: boolean; clock: number }
export type PermRow = { key: PermKey | 'none'; name: string; level: string; why: string; control: string; kind: 'sandbox' | 'native' | 'none'; how: string; on: boolean; broad: boolean; canToggle: boolean }
export type Result = { type: Job['type'] } & ({ ok: true } | { ok: false; error: string })

const OFFLINE = 'No network connection. Turn Wi-Fi on and try again.'
const CHECKSUM = 'The download did not match its checksum (simulated). Try again.'
const PINS = 4

export const sizeText = (mb: number) => (mb >= 1000 ? `${(mb / 1000).toFixed(1)} GB` : `${mb} MB`)

const sandboxed = (id: SoftId) => CATALOG[id].source === 'flathub'
function drop<T>(map: ById<T>, id: SoftId): ById<T> {
  const out = { ...map }
  delete out[id]
  return out
}
const preinstalled = (id: SoftId): Installed => {
  const c = CATALOG[id]
  return { ver: c.ver, pin: false, lpin: id === 'firefox', off: {}, used: c.used ?? 'Not yet', recent: c.recent ?? 0 }
}

export function defaultData(): SwData {
  const apps: SwData['apps'] = {}
  for (const id of SOFT_IDS) if (CATALOG[id].pre) apps[id] = preinstalled(id)
  return { apps, src: { flathub: true, beta: false, base: true, security: true }, jobs: {}, fail: {}, done: {}, fresh: {}, stale: {}, tried: {}, restart: false, clock: 10 }
}

const NAMES: Record<PermKey, string> = { files: 'Files and folders', network: 'Network', audio: 'Microphone and sound', camera: 'Camera', removable: 'Removable devices', background: 'Background activity' }
const PERM_KEYS = Object.keys(NAMES) as PermKey[]
const LEVEL = { host: 'All your files', home: 'Your home folder', documents: 'Documents folder', downloads: 'Downloads folder' }
const UNASKED = { network: 'network', audio: 'microphone', camera: 'camera', removable: 'removable devices' } as const

/** What an app asks for, and who would enforce each limit. Only an installed, sandboxed app can be changed. */
export function permRows(id: SoftId, installed?: Installed): PermRow[] {
  const c = CATALOG[id], sandbox = sandboxed(id), out: PermRow[] = []
  for (const key of PERM_KEYS) {
    const v = c.perms[key]
    if (!v) continue
    const on = !installed?.off[key]
    let name = NAMES[key], level = on ? 'Allowed' : 'Blocked', how = 'Takes effect the next time the app starts.', control = 'Flatpak sandbox', kind: PermRow['kind'] = 'sandbox'
    if (key === 'files' && c.perms.files) { level = on ? LEVEL[c.perms.files] : 'Only files you pick'; how = 'Blocking limits it to files you choose in the file picker. Takes effect at next start.' }
    if (key === 'audio') how = 'Flatpak grants recording and playback together, so blocking also silences the app. A microphone-only switch would need MOSAIC to enforce it.'
    if (v === 'devices') { name = 'Camera and all devices'; how = 'This package opens devices directly, so the camera cannot be blocked alone. Blocking removes all direct device access.' }
    if (v === 'portal') { control = 'Flatpak portal'; how = 'You are asked on first use and the answer can be withdrawn.' }
    if (key === 'background') { control = 'Needs MOSAIC'; kind = 'native'; how = 'Stopping a running program is the operating system’s job. This demo only records your choice.'; level = on ? 'Allowed' : 'Not allowed' }
    if (!sandbox) { control = 'Not sandboxed'; kind = 'none'; how = 'MOSAIC cannot limit this package from here.'; level = key === 'files' ? 'Same as the user running it' : 'Available' }
    out.push({ key, name, level, why: c.why[key] ?? '', control, kind, how, on: sandbox ? on : true, broad: v === 'host' || v === 'home' || v === 'devices', canToggle: !!installed && sandbox })
  }
  if (sandbox) {
    const not = (Object.keys(UNASKED) as (keyof typeof UNASKED)[]).filter((k) => !c.perms[k]).map((k) => UNASKED[k])
    if (not.length) out.push({ key: 'none', name: 'Not requested', level: not.join(', '), why: 'The sandbox gives no direct access to these.', control: 'Flatpak sandbox', kind: 'sandbox', how: '', on: false, broad: false, canToggle: false })
  }
  return out
}

/** One line for the permissions list: what stands out about an app's access. */
export function permSummary(id: SoftId, installed?: Installed): string {
  if (!sandboxed(id)) return 'Not sandboxed'
  const rows = permRows(id, installed).filter((r) => r.key !== 'none')
  const blocked = rows.filter((r) => !r.on).length
  return blocked ? `${blocked} blocked` : rows.some((r) => r.broad) ? 'Broad access' : 'Limited access'
}

export function hasUpdate(d: SwData, id: SoftId): boolean {
  const st = d.apps[id], next = CATALOG[id].next
  return !!st && !!next && st.ver !== next
}

export function start(d: SwData, id: SoftId, type: Job['type'], online: boolean): SwData {
  if (d.jobs[id] || !d.src[CATALOG[id].source] || (type === 'install' ? !!d.apps[id] : !hasUpdate(d, id))) return d
  if (!online) return { ...d, fail: { ...d.fail, [id]: OFFLINE } }
  return { ...d, fail: drop(d.fail, id), fresh: drop(d.fresh, id), done: drop(d.done, id), jobs: { ...d.jobs, [id]: { type, phase: 'download', pct: 0 } } }
}

/** One step of a job. A `result` means the job has ended. `stale` is left to the caller, which knows what is running. */
export function tick(d: SwData, id: SoftId, online: boolean): { data: SwData; result?: Result } {
  const j = d.jobs[id], c = CATALOG[id]
  if (!j) return { data: d }
  const jobs = drop(d.jobs, id), type = j.type
  const stop = (error: string, tried = d.tried) => ({ data: { ...d, jobs, tried, fail: { ...d.fail, [id]: error } }, result: { type, ok: false as const, error } })
  const downloading = j.phase === 'download'
  if (downloading && !online) return stop(OFFLINE)
  const pct = Math.min(100, j.pct + (downloading ? (c.mb > 250 ? 7 : 11) : 17))
  if (c.flaky && type === 'update' && downloading && pct >= 55 && !d.tried[id]) return stop(CHECKSUM, { ...d.tried, [id]: true })
  if (pct < 100 || downloading) return { data: { ...d, jobs: { ...d.jobs, [id]: pct >= 100 ? { type, phase: 'install', pct: 0 } : { ...j, pct } } } }
  const result: Result = { type, ok: true }
  if (type === 'install') return { data: { ...d, jobs, apps: { ...d.apps, [id]: { ver: c.ver, pin: false, lpin: false, off: {}, used: 'Not yet', recent: 0 } }, fresh: { ...d.fresh, [id]: true } }, result }
  const st = d.apps[id]
  if (!st || !c.next) return { data: { ...d, jobs } }
  return { data: { ...d, jobs, apps: { ...d.apps, [id]: { ...st, ver: c.next } }, done: { ...d.done, [id]: true }, restart: d.restart || !!c.restart }, result }
}

export const cancel = (d: SwData, id: SoftId): SwData => (d.jobs[id] ? { ...d, jobs: drop(d.jobs, id) } : d)

export function uninstall(d: SwData, id: SoftId): SwData {
  if (!d.apps[id] || CATALOG[id].fixed) return d
  return { ...d, apps: drop(d.apps, id), jobs: drop(d.jobs, id), fail: drop(d.fail, id), done: drop(d.done, id), fresh: drop(d.fresh, id), stale: drop(d.stale, id) }
}

const patch = (d: SwData, id: SoftId, st: Installed): SwData => ({ ...d, apps: { ...d.apps, [id]: st } })

export function togglePerm(d: SwData, id: SoftId, key: PermKey): SwData {
  const st = d.apps[id]
  if (!st || !sandboxed(id) || !CATALOG[id].perms[key]) return d
  return patch(d, id, { ...st, off: { ...st.off, [key]: !st.off[key] } })
}

export function toggleSource(d: SwData, id: SourceId): SwData {
  const on = !d.src[id]
  let jobs = d.jobs
  if (!on) for (const app of SOFT_IDS) if (CATALOG[app].source === id && jobs[app]) jobs = drop(jobs, app)
  return { ...d, src: { ...d.src, [id]: on }, jobs }
}

/** The Spine holds four pinned applications. */
export function togglePin(d: SwData, id: SoftId): SwData | 'full' {
  const st = d.apps[id]
  if (!st) return d
  if (!st.pin && Object.values(d.apps).filter((a) => a.pin).length >= PINS) return 'full'
  return patch(d, id, { ...st, pin: !st.pin })
}

export function toggleLauncherPin(d: SwData, id: SoftId): SwData {
  const st = d.apps[id]
  return st ? patch(d, id, { ...st, lpin: !st.lpin }) : d
}

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const rec = (v: unknown): Record<string, unknown> => (isRec(v) ? v : {})

/** Stored data is untrusted: anything unreadable gives null (the caller uses its defaults); only known fields are read back. */
export function parseSoftware(text: string | null): SwData | null {
  if (text === null) return null
  let data: unknown
  try { data = JSON.parse(text) } catch { return null }
  if (!isRec(data) || data.v !== 1 || !isRec(data.apps)) return null
  const base = defaultData(), apps: SwData['apps'] = {}, done: SwData['done'] = {}, tried: SwData['tried'] = {}
  let pins = 0
  for (const id of SOFT_IDS) {
    if (rec(data.done)[id] === true) done[id] = true
    if (rec(data.tried)[id] === true) tried[id] = true
    const a = data.apps[id]
    if (!isRec(a)) {
      if (CATALOG[id].fixed) apps[id] = preinstalled(id) // a system component cannot be missing
      continue
    }
    const off: Installed['off'] = {}
    for (const k of PERM_KEYS) if (rec(a.off)[k] === true) off[k] = true
    const pin = a.pin === true && pins < PINS
    if (pin) pins++
    apps[id] = { ver: typeof a.ver === 'string' ? a.ver : CATALOG[id].ver, pin, lpin: a.lpin === true, off, used: typeof a.used === 'string' ? a.used : 'Not yet', recent: typeof a.recent === 'number' ? a.recent : 0 }
  }
  const src = { ...base.src }
  for (const { id } of SOURCES) {
    const v = rec(data.src)[id]
    if (typeof v === 'boolean') src[id] = v
  }
  return { ...base, apps, src, done, tried, restart: data.restart === true, clock: typeof data.clock === 'number' ? data.clock : base.clock }
}

export const serializeSoftware = ({ apps, src, done, tried, restart, clock }: SwData): string => JSON.stringify({ v: 1, apps, src, done, tried, restart, clock })

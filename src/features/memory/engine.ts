// Pure Memory rules, ported from design/source/Desktop.dc.html (memSources, memIndex, memSearch, memRelated, memAsk, memAct, memStep).
import { ACTIVITY_OPS, defaultData, EXCLUSION_KINDS, FILES, REL_KINDS, RELATIONS, type Activity, type CollItem, type Collection, type Exclusion, type MemData, type MemFile, type Source } from './fixtures'

export { defaultData }
export type { Activity, CollItem, Collection, Exclusion, MemData, MemFile, Source }

export type Status = 'Not indexed' | 'Permission required' | 'File unavailable' | 'Indexing failed' | 'Index paused' | 'Scanning files' | 'Up to date'
export type SourceView = Source & { status: Status; searchable: boolean; count: number }
export type Filters = { type: string; date: string; source: string; ws: string; project: string; cat: string }
export const NO_FILTERS: Filters = { type: 'Any', date: 'Any', source: 'Any', ws: 'Any', project: 'Any', cat: 'Any' }
export type Hit = MemFile & { level: 'Strong match' | 'Related match' | 'Possible match'; why: string[]; rank: number; srcPath: string }
export type Citation = { n: number; id: string; name: string; path: string; fact: string; excerpt: string }
export type Answer = { lead: string; items: Citation[]; searched: number; none?: true; note?: string; diff?: [string, string, string][]; shots?: string[] }
export type RelRow = { id: string; kind: string; reason: string; kept: boolean }
export type Place = { id: string; type: 'Project' | 'Workspace' | 'Topic' | 'Snapshot'; name: string; reason: string; kept: boolean }
export type Related = { me: MemFile; links: (RelRow & { file: MemFile })[]; places: Place[]; gone: (RelRow & { file: { name: string } })[] }

/* ---------- permission ---------- */

export function sources(d: MemData): SourceView[] {
  return d.src.filter((x) => !x.removed).map((x) => {
    const status: Status = d.deleted ? 'Not indexed' : !x.perm ? 'Permission required' : x.gone ? 'File unavailable' : x.failed ? 'Indexing failed' : x.paused || !d.indexing ? 'Index paused' : x.scan < 100 ? 'Scanning files' : !x.indexed ? 'Not indexed' : 'Up to date'
    const searchable = x.perm && !x.gone && x.indexed && !d.deleted
    return { ...x, status, searchable, count: searchable ? Math.max(0, x.n - d.excl.filter((e) => e.src === x.id).reduce((a, e) => a + e.n, 0)) : 0 }
  })
}

const within = (path: string, folder: string) => path === folder || path.startsWith(`${folder}/`)

/** Whether an exclusion of this kind and value covers a file. Every kind except `File type` is a path. */
export const covers = (e: Pick<Exclusion, 'kind' | 'value'>, path: string): boolean =>
  e.kind === 'File type' ? path.toLowerCase().endsWith(e.value.replace('*', '').toLowerCase()) : within(path, e.value)

const excluded = (d: MemData, path: string) => d.excl.some((e) => covers(e, path))

export const canRead = (d: MemData, path: string): boolean => !excluded(d, path) && sources(d).some((s) => s.searchable && within(path, s.path))

export function index(d: MemData): MemFile[] {
  if (!serviceOk(d)) return []
  const ok = sources(d).filter((s) => s.searchable)
  // The path check as well as the id: stored data must not point a sample folder's id somewhere else.
  return FILES.filter((f) => ok.some((s) => s.id === f.src && within(f.path, s.path)) && !excluded(d, f.path))
}

const serviceOk = (d: MemData) => d.demo !== 'service' && d.demo !== 'corrupt'

/** What global Search may list: permission, and a service that can answer. */
export const searchReadable = (d: MemData, path: string): boolean => serviceOk(d) && canRead(d, path)

/** Why global Search may be missing files, or ''. */
export function searchNote(d: MemData): string {
  if (!serviceOk(d)) return 'File search is unavailable. Open Memory to see why and fix it.'
  if (d.deleted) return 'The memory index is deleted, so files are not listed. Rebuild it in Memory.'
  const list = sources(d)
  const scanning = list.filter((x) => x.searchable && x.status === 'Scanning files')
  if (scanning.length) return `Still reading ${scanning.map((x) => `${x.path} (${x.scan}%)`).join(', ')}. Some results may be missing until it finishes.`
  return list.some((x) => x.perm) ? '' : 'No folders are shared with search yet, so only apps and spaces appear. Choose folders in Memory to find files.'
}

/** Activity without the rows that name a file Memory may no longer read. `Skipped` rows stay: they record the exclusion. */
export const visibleActivity = (d: MemData): Activity[] =>
  d.act.filter(({ file, path, op }) => op === 'Skipped' || path === '—' || file === path || path.endsWith(`/${file}`) || canRead(d, `${path}/${file}`))

/* ---------- typed values ---------- */

export const cleanPath = (path: string): string => path.trim().replace(/\/{2,}/g, '/').replace(/(.)\/$/, '$1')

const CREDENTIALS = /(\.ssh|\.gnupg|\.aws|keyring|password)/i

const DOTTED = 'Enter the folder path without . or .. parts.'
const dotted = (p: string) => p.split('/').some((s) => s === '.' || s === '..')

function pathRefusal(p: string): string | null {
  if (p === '~' || p === '/' || p === '/root' || /^\/home(\/[^/]+)?$/.test(p)) return 'Choose a folder, not your whole home folder or disk.'
  if (!/^~?\/[^*]+$/.test(p)) return 'Enter a folder path that starts with ~/ or /.'
  if (CREDENTIALS.test(p)) return 'That location holds credentials. It is excluded by default and cannot be added.'
  return dotted(p) ? DOTTED : null
}

/** Why a typed folder cannot be added, or null. The path to store is `cleanPath(path)`. */
export function folderError(d: MemData, path: string): string | null {
  const p = cleanPath(path)
  return pathRefusal(p) ?? (sources(d).some((s) => s.path === p && s.perm) ? `${p} is already a source.` : null)
}

/** The stored form of a typed exclusion, or null when it has the wrong shape. */
export function exclusionValue(kind: Exclusion['kind'], value: string): string | null {
  const v = cleanPath(value)
  if (kind === 'File type') return /^\*?\.\w+$/.test(v) ? `*${v.replace('*', '')}` : null
  return /^(~|\/.)/.test(v) && !dotted(v) ? v : null
}

// A stored exclusion is repaired, not dropped, for its spelling: dropping it would show the files again.
function storedExclusion(kind: Exclusion['kind'], value: string): string | null {
  if (kind === 'File type') return exclusionValue(kind, value)
  const parts: string[] = []
  for (const s of cleanPath(value).split('/')) {
    if (s === '..') parts.pop()
    else if (s !== '.') parts.push(s)
  }
  return exclusionValue(kind, parts.join('/'))
}

export function exclusionError(d: MemData, kind: Exclusion['kind'], value: string): string | null {
  const v = exclusionValue(kind, value)
  if (v === null) return kind === 'File type' ? 'Enter a file type such as .csv.' : dotted(cleanPath(value)) ? DOTTED : 'Enter a path that starts with ~/ or /.'
  return d.excl.some((e) => e.value === v) ? `${v} is already excluded.` : null
}

export const isLink = (url: string): boolean => /^https?:\/\/\S+\.\S+/.test(url)

/* ---------- search, related, ask ---------- */

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
export const dayLabel = (d: number): string => (d === 27 ? 'Today' : d === 26 ? 'Yesterday' : d > 0 ? `${WEEKDAYS[(d + 6) % 7]} ${d} Nov` : `${31 + d} Oct`)

const STOP = new Set('a an the i my me in on of to for and or is are was were did do does what which show find search give list all any everything related associated about with containing contains that this these those file files save saved changed change opened open read two compare page from workspace project last week month yesterday today it say said'.split(' '))
// A Map, so a typed word such as "constructor" finds nothing inherited.
const SYNONYMS = new Map([['login', ['login', 'sign in']], ['endpoint', ['endpoint', 'route']], ['replication', ['replication', 'replica']]])
const DATE_FILTERS: Partial<Record<string, string>> = { Today: 'today', Yesterday: 'yesterday', 'This week': 'this week', 'Last week': 'last week', 'This month': 'this month', 'Last month': 'last month' }

const inTime = (d: number, t?: string) => !t || (t === 'today' ? d === 27 : t === 'yesterday' ? d === 26 : t === 'this week' ? d >= 23 : t === 'last week' ? d >= 16 && d <= 22 : t === 'this month' ? d > 0 : d <= 0 && d > -31)
const quoted = (terms: string[]) => terms.map((t) => `“${t}”`).join(', ')

export function searchMemory(d: MemData, query: string, filters: Filters = NO_FILTERS): { results: Hit[]; read: string[]; terms: string[]; unmatched: string[]; idle: boolean } {
  const raw = ` ${query.toLowerCase().replace(/[?!,“”"’']/g, ' ').replace(/\.(\s|$)/g, ' ')} `
  let q = raw
  const read: string[] = [], need = { types: [] as string[], ext: '', time: '', field: 'day' as 'day' | 'opened', ws: '', project: '' }
  const take = (re: RegExp, fn: (word: string) => void) => {
    const hit = q.match(re)
    if (hit) { fn(hit[1] ?? ''); q = q.replace(new RegExp(re.source, 'g'), ' ') }
  }
  take(/ (study|development|creator) workspace /, (w) => { need.ws = w.charAt(0).toUpperCase() + w.slice(1); read.push(`workspace: ${need.ws}`) })
  take(/ (yesterday|today|last week|this week|last month|this month) /, (w) => { need.time = w })
  if (/ (opened|read) /.test(raw)) need.field = 'opened'
  if (need.time) read.push(`${need.field === 'opened' ? 'opened ' : 'changed '}${need.time}`)
  take(/ pdfs? /, () => { need.ext = 'pdf'; read.push('format: PDF') })
  take(/ screenshots? /, () => { need.types.push('Screenshots') })
  take(/ notes? /, () => { need.types.push('Notes') })
  take(/ documents? /, () => { need.types.push('Documents') })
  if (need.types.length) read.push(`type: ${need.types.join(' or ')}`)
  take(/ devpulse /, () => { need.project = 'DevPulse' })
  take(/ thesis /, () => { need.project = 'Thesis' })
  if (need.project) read.push(`project: ${need.project}`)
  const terms = [...new Set(q.split(/\s+/).map((w) => w.replace(/^[.-]+|[.-]+$/g, '')).filter((w) => w.length > 1 && !STOP.has(w)).map((w) => (w.length > 4 && w.endsWith('s') ? w.slice(0, -1) : w)))]
  if (terms.length) read.push(`words: ${terms.join(', ')}`)

  const any = (v: string) => !v || v === 'Any'
  const f = filters, filtered = !Object.values(f).every(any)
  const constrained = need.types.length || need.ext || need.time || need.ws || need.project
  if (!terms.length && !constrained && !filtered) return { results: [], read, terms, unmatched: [], idle: true }

  const srcPaths = new Map(sources(d).map((s) => [s.id, s.path]))
  const found = new Set<string>(), results: Hit[] = []
  for (const r of index(d)) {
    const hay = `${r.name} ${r.words} ${r.excerpt} ${r.text}`.toLowerCase(), head = `${r.name} ${r.words}`.toLowerCase()
    const has = (text: string) => (t: string) => (SYNONYMS.get(t) ?? [t]).some((x) => text.includes(x))
    const hits = terms.filter(has(hay))
    hits.forEach((t) => found.add(t))
    const srcPath = srcPaths.get(r.src) ?? ''
    if (need.types.length && !need.types.includes(r.type)) continue
    if (need.ext && r.ext !== need.ext) continue
    if (!inTime(r[need.field], need.time)) continue
    if (need.ws && r.ws !== need.ws) continue
    if (need.project && r.project !== need.project) continue
    if (!any(f.type) && r.type !== f.type) continue
    if (!any(f.date) && !inTime(r.day, DATE_FILTERS[f.date])) continue
    if (!any(f.source) && srcPath !== f.source) continue
    if (!any(f.ws) && r.ws !== f.ws) continue
    if (!any(f.project) && r.project !== f.project) continue
    if (!any(f.cat) && r.cat !== f.cat) continue
    if (terms.length && !hits.length) continue
    const all = hits.length === terms.length, strong = all && terms.every(has(head))
    const level: Hit['level'] = !terms.length || strong ? 'Strong match' : all || hits.length * 2 > terms.length ? 'Related match' : 'Possible match'
    const why: string[] = []
    if (hits.length) why.push(`Found ${quoted(hits)} in the ${r.type === 'Screenshots' ? 'image text or name' : r.meta ? 'name' : 'name or text'}`)
    if (terms.length > hits.length) why.push(`Not found: ${quoted(terms.filter((t) => !hits.includes(t)))}`)
    if (need.time) why.push(`${need.field === 'opened' ? 'Opened ' : 'Changed '}${dayLabel(r[need.field])}, inside “${need.time}”`)
    if (need.ext) why.push('It is a PDF')
    if (need.types.length) why.push(`Type is ${r.type.toLowerCase()}`)
    if (need.ws) why.push(`Belongs to the ${r.ws} workspace`)
    if (need.project) why.push(`Filed under the ${r.project} project`)
    if (filtered) why.push('Passes the filters you set')
    const rank = (level === 'Strong match' ? 300 : level === 'Related match' ? 200 : 100) + hits.length * 10 + (/ (endpoint|code|function) /.test(raw) && r.type === 'Code' ? (r.path.includes('/api/') ? 70 : 50) : 0) + r.day / 10
    results.push({ ...r, level, why, rank, srcPath })
  }
  results.sort((a, b) => b.rank - a.rank)
  return { results, read, terms, unmatched: terms.filter((t) => !found.has(t)), idle: false }
}

export function related(d: MemData, id: string, snapshotName?: string): Related | null {
  const by = new Map(index(d).map((r) => [r.id, r]))
  const me = by.get(id)
  if (!me) return null
  const { removed, kind, kept } = d.rel
  const links: Related['links'] = [], places: Place[] = [], gone: Related['gone'] = []
  for (const x of RELATIONS) {
    const file = by.get(x.a === id ? x.b : x.b === id ? x.a : '')
    if (file) (removed[x.id] ? gone : links).push({ id: x.id, file, kind: kind[x.id] || x.kind, reason: x.reason, kept: !!kept[x.id] })
  }
  const place = (k: string, type: Place['type'], name: string, reason: string) => {
    const key = `${id}:${k}`
    if (removed[key]) gone.push({ id: key, kind: type, file: { name }, reason, kept: !!kept[key] })
    else places.push({ id: key, type, name, reason, kept: !!kept[key] })
  }
  if (me.project) place('p', 'Project', me.project, me.path.toLowerCase().includes(`/${me.project.toLowerCase()}/`) ? `The file is inside the ${me.project} folder.` : `Its name or text refers to ${me.project}.`)
  if (me.ws) place('w', 'Workspace', me.ws, `Last used in the ${me.ws} workspace.`)
  if (me.topic === 'api2') place('t', 'Topic', 'API v2 migration', 'The text or code refers to the v1 or v2 pulse route.')
  if (snapshotName && ['pulse', 'apinotes', 'auth', 'standup'].includes(id)) place('s', 'Snapshot', `DevPulse “${snapshotName}”`, 'That saved workspace holds the window used for this file.')
  return { me, links, places, gone }
}

const cite = (list: MemFile[]): Citation[] => list.map((r, i) => ({ n: i + 1, id: r.id, name: r.name, path: r.path, fact: r.fact, excerpt: r.excerpt }))

export function ask(d: MemData, query: string): Answer | null {
  const files = index(d), q = query.toLowerCase(), searched = files.length
  if (!query.trim()) return null
  if (!searched) return { lead: 'There is nothing indexed that I am allowed to read, so I have no answer. Add or allow a folder, then ask again.', items: [], none: true, searched: 0 }
  if (q.includes('compare') && q.includes('screenshot')) {
    const two = ['login2', 'login3'].flatMap((id) => files.filter((r) => r.id === id))
    if (two.length < 2) return { lead: `I can only read ${two.length} of the two sign-in screenshots, so I will not compare them. Check that Screenshots and Downloads are allowed.`, items: cite(two), none: true, searched }
    return { lead: 'Comparing the two sign-in screenshots. These differences come from sample image text and layout:', items: cite(two), diff: [['Layout', 'One centred column', 'Brand panel beside the form'], ['Heading', '“Sign in”', '“Sign in to DevPulse”'], ['Actions', 'Sign in, plus “Sign in with key”', 'A single Continue button'], ['Saved', dayLabel(17), dayLabel(24)]], shots: ['login2', 'login3'], searched, note: 'The files do not say which version was chosen.' }
  }
  let list: MemFile[], lead: string, note = ''
  if (q.includes('v2') && q.includes('migration')) {
    list = files.filter((r) => r.topic === 'api2').sort((a, b) => b.day - a.day)
    lead = `${list.length} indexed files refer to the API v2 migration:`
    note = 'The list covers permitted folders only. It does not say whether the migration is finished.'
  } else if (q.includes('thesis') && (q.includes('note') || q.includes('document'))) {
    list = files.filter((r) => r.project === 'Thesis' && (r.type === 'Notes' || r.type === 'Documents'))
    lead = 'Notes and documents filed with your thesis:'
    note = sources(d).some((s) => s.id === 'documents' && !s.searchable) ? '~/Documents is not allowed, so anything stored there is missing from this list.' : ''
  } else {
    const found = searchMemory(d, query)
    if (found.unmatched.length) return { lead: `I do not have enough in your indexed files to answer that. Nothing mentions ${quoted(found.unmatched)}, and I will not guess.`, items: cite(found.results.slice(0, 3)), none: true, searched, note: found.results.length ? 'The files below match other words only.' : '' }
    list = found.results.slice(0, 4)
    lead = 'These indexed files match. I am quoting them, not drawing conclusions:'
  }
  if (!list.length) return { lead: 'I found nothing in your indexed files that answers that, and I will not guess.', items: [], none: true, searched }
  return { lead, items: cite(list), searched, note }
}

/* ---------- scans ---------- */

/** Puts a row at the top of Activity. The list keeps the newest 40. */
export function addActivity(d: MemData, file: string, path: string, op: Activity['op'], result: string): MemData {
  const seq = d.seq + 1
  return { ...d, seq, act: [{ id: seq, file, path, op, time: '14:20', result }, ...d.act].slice(0, 40) }
}

/** One step of every running scan; the same object when nothing is scanning. */
export function scanStep(d: MemData): MemData {
  const run = new Set(sources(d).filter((s) => s.status === 'Scanning files').map((s) => s.id))
  if (!run.size || d.demo) return d
  let out = d
  const src = d.src.map((x) => {
    if (!run.has(x.id)) return x
    const scan = Math.min(100, x.scan + 12)
    if (scan < 100) return { ...x, scan }
    out = addActivity(out, x.path, x.path, 'Scan', `Finished: ${x.n.toLocaleString('en-US')} items checked (simulated)`)
    return { ...x, scan, indexed: true, last: '14:20' }
  })
  const still = src.some((x) => !x.removed && x.scan < 100 && !x.paused && x.perm && !x.gone)
  return { ...out, src, last: out === d ? d.last : '14:20', rebuilding: d.rebuilding && still }
}

/* ---------- the window's summary ---------- */

export type Banner = { tone: 'red' | 'amb' | 'mint'; title: string; body: string; label: string; act: 'rebuild' | 'fix' | 'add' | 'resumeAll' | 'activity' }

const NEXT: Partial<Record<Status, string>> = { 'Permission required': 'Allow access or remove it.', 'File unavailable': 'Connect the drive, then scan again.', 'Indexing failed': 'Scan it again.' }
const B = (tone: Banner['tone'], title: string, body: string, label: string, act: Banner['act']): Banner => ({ tone, title, body, label, act })

function bannerOf(d: MemData, count: number): Banner | null {
  if (d.demo === 'corrupt') return B('red', 'The memory index is damaged (simulated)', 'Search is off so you do not get wrong results. Your files are not affected. Rebuild the index.', 'Rebuild index', 'rebuild')
  if (d.demo === 'service') return B('red', 'The search service is not responding (simulated)', 'Folders and settings still work. Restart the service, or try again in a moment.', 'Restart service', 'fix')
  if (d.demo === 'storage') return B('amb', 'Not enough space for the index (simulated)', '1,988 MB of 2,048 MB used, so indexing stopped. Existing entries still search. Free space or exclude large folders.', 'Free space', 'fix')
  if (d.deleted) return B('amb', 'The memory index is deleted', 'Nothing is searchable by content. Your original files, collections and exclusions are still here.', 'Rebuild index', 'rebuild')
  if (!count) return B('amb', 'No folders selected', 'MOSAIC remembers nothing until you choose a folder.', 'Add a folder', 'add')
  if (d.rebuilding) return B('mint', 'Rebuilding the index (simulated)', 'Results return folder by folder as each scan finishes.', d.indexing ? 'View activity' : 'Resume', d.indexing ? 'activity' : 'resumeAll')
  if (!d.indexing) return B('amb', 'All indexing is paused', 'Existing entries stay searchable. New and changed files are not read.', 'Resume indexing', 'resumeAll')
  return null
}

export function summary(d: MemData) {
  const list = sources(d)
  const sum = (some: SourceView[]) => some.reduce((a, x) => a + x.count, 0)
  const total = sum(list.filter((x) => !x.files)), single = sum(list.filter((x) => x.files))
  const attention = list.flatMap((x) => { const next = NEXT[x.status]; return next ? [{ id: x.id, path: x.path, status: x.status, next }] : [] })
  const scanning = list.filter((x) => x.status === 'Scanning files')
  const failed = visibleActivity(d).filter((a) => a.op === 'Failed' && a.retry).length
  const health = d.demo === 'corrupt' ? 'Index damaged' : d.demo === 'service' ? 'Search unavailable' : d.demo === 'storage' ? 'Out of index space' : d.deleted ? 'Index deleted' : !list.length ? 'Nothing selected' : !total && !single ? (scanning.length ? 'Building' : 'Empty') : attention.length || failed ? 'Needs attention' : 'Good'
  return {
    sources: list, total, single, attention, failed, health, banner: bannerOf(d, list.length),
    folderCount: list.filter((x) => x.searchable && !x.files).length,
    scanning: scanning.map((x) => x.path),
    paused: list.filter((x) => x.status === 'Index paused').map((x) => x.path),
    percent: scanning.length ? Math.round(scanning.reduce((a, x) => a + x.scan, 0) / scanning.length) : 100,
    used: d.deleted ? 0 : d.demo === 'storage' ? 1988 : Math.round((184 * (total + single)) / 1594), // sample megabytes
    last: d.deleted || !list.length ? 'Never' : d.last,
  }
}

/* ---------- storage ---------- */

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const rec = (v: unknown): Record<string, unknown> => (isRec(v) ? v : {})
const rows = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(isRec) : [])
const str = (v: unknown, or = ''): string => (typeof v === 'string' ? v : or)
const num = (v: unknown, or: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : or)
const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => list.some((x) => x === v)
const entries = <T>(v: unknown, ok: (x: unknown) => x is T): Record<string, T> => Object.fromEntries(Object.entries(rec(v)).filter((e): e is [string, T] => ok(e[1])))

function readSources(v: unknown): Source[] {
  const out: Source[] = []
  for (const x of rows(v)) {
    const { id, path, n, scan, perm, paused, gone, indexed, removed } = x
    if (typeof id !== 'string' || typeof path !== 'string' || typeof n !== 'number' || !Number.isFinite(n) || typeof scan !== 'number' || !Number.isFinite(scan)) continue
    if (typeof perm !== 'boolean' || typeof paused !== 'boolean' || typeof gone !== 'boolean' || typeof indexed !== 'boolean' || typeof removed !== 'boolean') continue
    if (path !== cleanPath(path) || pathRefusal(path) || out.some((s) => s.id === id || s.path === path)) continue
    out.push({ id, path, n, types: str(x.types), ws: str(x.ws), perm, paused, gone, ...(x.failed === true ? { failed: true } : {}), ...(x.files === true ? { files: true } : {}), scan: Math.min(100, Math.max(0, scan)), indexed, removed, last: str(x.last, 'Never'), ex: num(x.ex, 0) })
  }
  return out
}

/** Stored data is untrusted: anything unreadable gives null (the caller uses its defaults); only known fields are read back. */
export function parseMemory(text: string | null): MemData | null {
  if (text === null) return null
  let data: unknown
  try { data = JSON.parse(text) } catch { return null }
  if (!isRec(data) || data.v !== 1 || !Array.isArray(data.src) || !Array.isArray(data.excl) || !Array.isArray(data.colls)) return null
  const base = defaultData(true), excl: Exclusion[] = [], colls: Collection[] = [], act: Activity[] = []
  for (const { id, kind, value, n, src } of rows(data.excl)) {
    if (typeof id !== 'string' || !oneOf(EXCLUSION_KINDS, kind) || typeof value !== 'string') continue
    const clean = storedExclusion(kind, value)
    if (clean !== null) excl.push({ id, kind, value: clean, n: num(n, 0), src: str(src) })
  }
  for (const c of rows(data.colls)) {
    if (typeof c.id !== 'string' || typeof c.name !== 'string') continue
    const items: CollItem[] = []
    for (const { k, id } of rows(c.items)) if (oneOf(['file', 'link', 'ws'] as const, k) && typeof id === 'string' && (k !== 'link' || isLink(id))) items.push({ k, id })
    colls.push({ id: c.id, name: c.name, desc: str(c.desc), items })
  }
  for (const { id, file, path, op, time, result, retry } of rows(data.act).slice(0, 40)) {
    if (typeof id === 'number' && typeof file === 'string' && typeof path === 'string' && oneOf(ACTIVITY_OPS, op) && typeof time === 'string' && typeof result === 'string') act.push({ id, file, path, op, time, result, ...(typeof retry === 'boolean' ? { retry } : {}) })
  }
  const yes = (v: unknown): v is true => v === true
  const rel = rec(data.rel)
  return {
    src: readSources(data.src), excl, colls, act,
    rel: { removed: entries(rel.removed, yes), kind: entries(rel.kind, (v) => oneOf(REL_KINDS, v)), kept: entries(rel.kept, yes) },
    deleted: data.deleted === true, indexing: data.indexing !== false, rebuilding: data.rebuilding === true, demo: null,
    last: str(data.last, base.last), seq: num(data.seq, base.seq), nc: num(data.nc, base.nc),
  }
}

export const serializeMemory = ({ src, excl, colls, rel, act, deleted, indexing, rebuilding, last, seq, nc }: MemData): string =>
  JSON.stringify({ v: 1, src, excl, colls, rel, act, deleted, indexing, rebuilding, last, seq, nc })

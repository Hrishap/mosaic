import { describe, expect, it } from 'vitest'
import { ask, canRead, cleanPath, defaultData, exclusionError, exclusionValue, folderError, index, NO_FILTERS, parseMemory, related, scanStep, searchMemory, searchNote, searchReadable, serializeMemory, sources, summary, type MemData , visibleActivity } from './engine'

const d = defaultData()
const withMd: MemData = { ...d, excl: [...d.excl, { id: 'e9', kind: 'File type', value: '*.md', n: 0, src: '' }] }
const ids = (x: MemData) => index(x).map((f) => f.id)
const set = (id: string, change: object): MemData => ({ ...d, src: d.src.map((s) => (s.id === id ? { ...s, ...change } : s)) })

describe('index and permission', () => {
  it('holds only files from allowed, connected, indexed folders', () => {
    expect(index(defaultData(true))).toEqual([])
    expect(index(d).some((f) => f.src === 'documents')).toBe(false)
    expect(canRead(d, '~/Documents/Thesis/thesis-draft.odt')).toBe(false)
    expect(canRead(d, '~/Notes/api-v2-migration.md')).toBe(true)
    expect(canRead(d, '~/Notesx/a.md')).toBe(false)
    expect(ids(set('notes', { perm: false }))).not.toContain('migr')
    expect(ids(set('notes', { removed: true }))).not.toContain('migr')
  })
  it('does not trust a source id that points at another folder', () => {
    expect(ids(set('notes', { path: '~/Other' }))).not.toContain('migr')
  })
  it('is empty when deleted or the service is down', () => {
    for (const x of [{ ...d, deleted: true }, { ...d, demo: 'service' as const }, { ...d, demo: 'corrupt' as const }]) expect(index(x)).toEqual([])
    expect(index({ ...d, demo: 'storage' })).not.toEqual([])
  })
  it('reports status, and keeps a paused folder searchable', () => {
    const by = Object.fromEntries(sources(d).map((s) => [s.id, s]))
    expect(by.documents).toMatchObject({ status: 'Permission required', searchable: false, count: 0 })
    expect(by.usb.status).toBe('File unavailable')
    expect(by.notes.status).toBe('Scanning files')
    expect(by.downloads).toMatchObject({ status: 'Index paused', searchable: true, count: 3 })
    expect(sources({ ...d, indexing: false }).find((s) => s.id === 'projects')!.status).toBe('Index paused')
  })
  it('does not call a folder up to date when it is not indexed', () => {
    const d = defaultData()
    const src = d.src.map((x) => (x.id === 'projects' ? { ...x, scan: 100, indexed: false } : x))
    expect(sources({ ...d, src }).find((x) => x.id === 'projects')).toMatchObject({ status: 'Not indexed', searchable: false })
  })
  it('hides an excluded file everywhere', () => {
    const md = (x: { path: string }) => x.path.endsWith('.md')
    expect(index(withMd).some(md)).toBe(false)
    expect(canRead(withMd, '~/Notes/api-v2-migration.md')).toBe(false)
    expect(searchMemory(withMd, 'pulse api v2 migration notes replication', NO_FILTERS).results.some(md)).toBe(false)
    expect(ask(withMd, 'Find everything related to my API v2 migration.')!.items.some(md)).toBe(false)
    expect(related(withMd, 'apinotes')).toBeNull()
    expect(related(withMd, 'pulse')!.links.some((l) => md(l.file))).toBe(false)
    const folder: MemData = { ...d, excl: [{ id: 'e9', kind: 'Sensitive location', value: '~/Notes', n: 0, src: 'notes' }] }
    expect(index(folder).some((f) => f.src === 'notes')).toBe(false)
  })
})

describe('typed paths', () => {
  it('refuses home, disk, dot segments and credential folders', () => {
    for (const p of ['~', '~/', '/', '//', '/home', '/home/alex', '/home//alex/', '/root', '/root/', '~alex', 'Notes', '~/a*', '~/Notes/../.ssh', '~/.SSH', '~/a/./b', '~/b/..'])
      expect(folderError(d, p), p).toBeTruthy()
    expect(folderError(d, '~/.SSH')).toContain('credentials')
    expect(folderError(d, '/home/alex')).toBe('Choose a folder, not your whole home folder or disk.')
    expect(folderError(d, '~/Notes/')).toBe('~/Notes is already a source.')
    expect(folderError(d, '~/Research')).toBeNull()
    expect(folderError(d, '~/Documents')).toBeNull()
    expect(cleanPath(' ~//Research// ')).toBe('~/Research')
  })
  it('validates exclusions', () => {
    expect(exclusionError(d, 'File type', 'csv')).toBe('Enter a file type such as .csv.')
    expect(exclusionError(d, 'Folder', 'Notes')).toBe('Enter a path that starts with ~/ or /.')
    expect(exclusionError(d, 'File type', '.log')).toBe('*.log is already excluded.')
    expect(exclusionError(d, 'File type', '.csv')).toBeNull()
    expect(exclusionError(d, 'File', '~/Notes/a.md')).toBeNull()
  })
  it('normalises path exclusions and refuses dot segments', () => {
    for (const v of ['~/Notes//study', '~//Notes/study/', ' ~/Notes/study// ']) expect(exclusionValue('Folder', v), v).toBe('~/Notes/study')
    for (const v of ['~/Notes/./study', '~/Notes/../x', '/', '//', 'Notes']) expect(exclusionError(d, 'Folder', v), v).toBeTruthy()
  })
})

describe('search, ask, related', () => {
  it('ranks and explains', () => {
    const r = searchMemory(d, 'Find screenshots containing a login page.', NO_FILTERS)
    expect(r.results[0].id).toBe('login3')
    expect(r.results[0].why.length).toBeGreaterThan(0)
    expect(searchMemory(d, '', NO_FILTERS).idle).toBe(true)
    expect(searchMemory(d, 'constructor toString', NO_FILTERS).results).toEqual([])
    expect(searchMemory(d, '', { ...NO_FILTERS, source: '~/Notes' }).results.every((h) => h.src === 'notes')).toBe(true)
  })
  it('cites sources and states missing context', () => {
    expect(ask(d, '  ')).toBeNull()
    expect(ask(d, 'what is my bank balance')!.none).toBe(true)
    const a = ask(d, 'Find everything related to my API v2 migration.')!
    expect(a.items.every((c) => ids(d).includes(c.id))).toBe(true)
    expect(a.items[0].n).toBe(1)
    expect(ask(defaultData(true), 'anything')!.lead).toContain('nothing indexed')
    expect(ask(d, 'compare the two screenshots')!.diff).toHaveLength(4)
    expect(ask(set('shots', { perm: false }), 'compare the two screenshots')!.none).toBe(true)
    expect(ask(d, 'list my thesis notes')!.note).toContain('~/Documents is not allowed')
  })
  it('links files, keeps removed links apart', () => {
    const r = related({ ...d, rel: { removed: { r1: true, 'apinotes:w': true }, kind: { r2: 'Reference' }, kept: {} } }, 'apinotes', 'Before review')!
    expect(r.links.map((l) => l.id)).not.toContain('r1')
    expect(r.links.find((l) => l.id === 'r2')!.kind).toBe('Reference')
    expect(r.gone.map((g) => g.id)).toEqual(['r1', 'apinotes:w'])
    expect(r.places.map((p) => p.type)).toEqual(['Project', 'Topic', 'Snapshot'])
    expect(related(d, 'apinotes')!.places.map((p) => p.type)).not.toContain('Snapshot')
  })
})

describe('scanStep', () => {
  it('adds 12 and records the finish', () => {
    let x = d
    expect(scanStep(x).src.find((s) => s.id === 'notes')!.scan).toBe(76)
    for (let i = 0; i < 3; i++) x = scanStep(x)
    expect(x.src.find((s) => s.id === 'notes')).toMatchObject({ scan: 100, indexed: true, last: '14:20' })
    expect(x.act[0]).toMatchObject({ file: '~/Notes', op: 'Scan', result: 'Finished: 96 items checked (simulated)' })
    expect(new Set(x.act.map((a) => a.id)).size).toBe(x.act.length)
    expect(scanStep(x)).toBe(x)
    expect(scanStep({ ...d, demo: 'storage' }).src).toBe(d.src)
  })
})

describe('stored data', () => {
  it('round-trips, without the demo problem', () => {
    expect(parseMemory(serializeMemory(d))).toEqual(d)
    expect(parseMemory(serializeMemory({ ...d, demo: 'corrupt' }))!.demo).toBeNull()
  })
  it('normalises a stored path exclusion instead of dropping it', () => {
    const excl = ['~/Notes//study', '~//Notes/study/', '~/Notes/./study', '~/Notes/x/../study'].map((value, i) => ({ id: `e${i}`, kind: 'Folder', value, n: 0, src: '' }))
    const p = parseMemory(JSON.stringify({ ...JSON.parse(serializeMemory(d)), excl }))!
    expect(p.excl.map((e) => e.value)).toEqual(Array(4).fill('~/Notes/study'))
    expect(ids(p)).not.toContain('dbrep')
  })
  it('drops a source with a non-finite number', () => {
    for (const key of ['n', 'scan']) {
      const text = serializeMemory({ ...d, src: [d.src[0]] }).replace(new RegExp(`"${key}":[0-9]+`), `"${key}":1e999`)
      expect(text).toContain('1e999')
      expect(parseMemory(text)!.src, key).toEqual([])
    }
  })
  it('rejects the unreadable and drops bad rows', () => {
    for (const t of [null, '{', 'null', '[]', '{"v":2,"src":[],"excl":[],"colls":[]}', '{"v":1,"src":[],"colls":[]}']) expect(parseMemory(t)).toBeNull()
    const bad = JSON.parse(serializeMemory(d))
    const ok = bad.src[0]
    bad.src = [ok, { ...ok, id: 'a', path: '~/.ssh' }, { ...ok, id: 'b', path: '/home/alex' }, { ...ok, id: 'c', path: '~/x/../y' }, { ...ok, id: 'd', path: '~/Y', perm: 'yes' }, { ...ok, path: '~/Z' }, 7]
    bad.excl = [bad.excl[0], { id: 'x', kind: 'Nope', value: '~/a' }, { id: 'y', kind: 'File type', value: '' }]
    bad.colls = [{ id: 'c1', name: 'A', items: [{ k: 'file', id: 'pulse' }, { k: 'link', id: 'javascript:alert(1)' }, null] }, { id: 2 }]
    bad.act = [bad.act[0], { id: 'no' }]
    bad.rel = { removed: { r1: true, r2: 'x' }, kind: { r1: 'Related', r2: 'Bogus' }, kept: 3 }
    bad.seq = 'many'
    const p = parseMemory(JSON.stringify(bad))!
    expect(p.src.map((s) => s.path)).toEqual(['~/Projects'])
    expect(p.excl).toHaveLength(1)
    expect(p.colls).toEqual([{ id: 'c1', name: 'A', desc: '', items: [{ k: 'file', id: 'pulse' }] }])
    expect(p.act).toHaveLength(1)
    expect(p.rel).toEqual({ removed: { r1: true }, kind: { r1: 'Related' }, kept: {} })
    expect(p.seq).toBe(20)
  })
})

describe('visibleActivity', () => {
  const names = (d: ReturnType<typeof defaultData>) => visibleActivity(d).map((a) => a.file)
  const d = defaultData()
  const revoke = (id: string) => ({ ...d, src: d.src.map((s) => (s.id === id ? { ...s, perm: false, indexed: false } : s)) })

  it('shows every sample row while the folders are searchable', () => {
    expect(visibleActivity(d)).toEqual(d.act)
  })
  it('hides file names from a revoked folder, keeping folder and Skipped rows', () => {
    const shown = names(revoke('projects'))
    expect(shown).not.toContain('review-board.sketch')
    expect(shown).not.toContain('slides-week9.pdf')
    expect(shown).not.toContain('private-keys')
    expect(shown).toEqual(expect.arrayContaining(['.env', 'node_modules', '~/Notes', 'ASSETS', 'standup-2026-11-27.md']))
  })
  it('hides excluded files, by folder and by type', () => {
    expect(names({ ...d, excl: [{ id: 'e', kind: 'Folder', value: '~/Notes/study', n: 0, src: 'notes' }] })).not.toContain('database-replication.md')
    expect(names({ ...d, excl: [{ id: 'e', kind: 'File type', value: '*.md', n: 0, src: '' }] })).not.toContain('standup-2026-11-27.md')
  })
  it('keeps rows that name no file after the index is deleted', () => {
    const rows = [{ id: 30, file: 'Memory index', path: '—', op: 'Scan' as const, time: '14:20', result: '' }]
    expect(visibleActivity({ ...d, deleted: true, act: rows })).toEqual(rows)
    expect(names({ ...d, deleted: true })).not.toContain('standup-2026-11-27.md')
  })
})

describe('summary', () => {
  it('counts the sample index and names what needs attention', () => {
    const s = summary(d)
    expect(s).toMatchObject({ total: 1591, single: 3, folderCount: 3, used: 184, percent: 64, health: 'Needs attention', banner: null, last: '14:12' })
    expect(s.attention.map((a) => a.path)).toEqual(['~/Documents', '/media/ASSETS'])
  })
  it('gives each problem its own banner, and the empty states theirs', () => {
    const act = (change: Partial<MemData>) => summary({ ...d, ...change }).banner?.act
    expect([act({ demo: 'corrupt' }), act({ demo: 'service' }), act({ demo: 'storage' })]).toEqual(['rebuild', 'fix', 'fix'])
    expect(act({ deleted: true })).toBe('rebuild')
    expect(act({ indexing: false })).toBe('resumeAll')
    expect(act({ rebuilding: true })).toBe('activity')
    expect(summary(defaultData(true))).toMatchObject({ total: 0, health: 'Nothing selected', last: 'Never', banner: { act: 'add' } })
  })
})

describe('global Search', () => {
  const path = '~/Projects/devpulse/src/api/pulse.ts'
  it('lists no file while the service is down or the index damaged, though permission stands', () => {
    for (const demo of ['service', 'corrupt'] as const) {
      expect(canRead({ ...defaultData(), demo }, path)).toBe(true)
      expect(searchReadable({ ...defaultData(), demo }, path)).toBe(false)
    }
    expect(searchReadable({ ...defaultData(), demo: 'storage' }, path)).toBe(true)
  })
  it('says why files may be missing', () => {
    expect(searchNote({ ...defaultData(), demo: 'service' })).toBe('File search is unavailable. Open Memory to see why and fix it.')
    expect(searchNote({ ...defaultData(), deleted: true })).toBe('The memory index is deleted, so files are not listed. Rebuild it in Memory.')
    expect(searchNote(defaultData())).toBe('Still reading ~/Notes (64%). Some results may be missing until it finishes.')
    expect(searchNote(defaultData(true))).toBe('No folders are shared with search yet, so only apps and spaces appear. Choose folders in Memory to find files.')
  })
})

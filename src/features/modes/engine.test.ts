import { describe, expect, it } from 'vitest'
import { DEFAULT_RULES } from '../notify/engine'
import type { Win } from '../../shell/types'
import { check, defaultData, hintFor, memoryOf, parseModes, plan, serializeModes, type ModesData, type World } from './engine'

const win = (app: string, o: Partial<Win> = {}): Win => ({ uid: 1, app: app as Win['app'], x: 0, y: 0, w: 400, h: 300, z: 1, min: false, max: false, group: null, ...o })
const world = (o: Partial<World> = {}): World => ({
  current: 'dev', sets: { dev: [], study: [], reel: [] }, installed: () => true, folderOk: () => true, appName: (a) => a, collName: (c) => `coll ${c}`,
  display: false, rules: { ...DEFAULT_RULES, allow: { calendar: true } }, focus: false, focusMin: 50, brk: 0, notifyOn: true,
  agents: { def: 'claude', name: (a) => a, ready: () => true, busy: [] }, ...o,
})
const d = defaultData()
const keys = (p: NonNullable<ReturnType<typeof plan>>) => p.items.map((i) => i.key)

describe('plan', () => {
  it('lists Developer from a bare desktop in the source order, grouped by steps 1 to 3', () => {
    const p = plan(d, world(), 'developer', 'config', {})!
    expect(keys(p)).toEqual(['open:code', 'open:term', 'open:web', 'layout', 'term', 'web', 'allow', 'sound', 'colls'])
    expect(new Set(p.items.map((i) => i.step))).toEqual(new Set([1, 2, 3, 4]))
    expect(p.items.every((i) => i.on)).toBe(true)
    expect(p.items.some((i) => i.key === 'agent')).toBe(false)
    expect(p.target).toBe('dev')
  })
  it('blocks an uninstalled app with a store fix and no open item', () => {
    const p = plan(d, world({ installed: (a) => a !== 'x-libreoffice' }), 'meeting', 'config', {})!
    const s = plan(d, world({ installed: (a) => a !== 'x-libreoffice' }), 'study', 'config', {}, 'writing')!
    expect(s.blocked.find((b) => b.act === 'store')?.v).toBe('x-libreoffice')
    expect(keys(s).some((k) => k.includes('x-libreoffice'))).toBe(false)
    expect(p.items.length).toBeGreaterThan(0)
  })
  it('blocks a folder Memory does not allow', () => {
    const p = plan(d, world({ folderOk: () => false }), 'developer', 'config', {})!
    expect(p.blocked.some((b) => b.title === 'Folder not accessible: ~/Projects' && b.act === 'memory')).toBe(true)
  })
  it('adds no focus item when Meeting is already running with the same minutes', () => {
    const w = world({ focus: true, focusMin: 60 })
    expect(keys(plan(d, w, 'meeting', 'config', {})!)).not.toContain('focus')
    expect(keys(plan(d, { ...w, focusMin: 30 }, 'meeting', 'config', {})!)).toContain('focus')
  })
  it('blocks an unavailable workspace and keeps the current one', () => {
    const p = plan(d, world({ current: 'study' }), 'podcast', 'config', {})!
    expect(p.blocked[0].title).toBe('Workspace not available: Client archive (on USB drive)')
    expect(keys(p)).not.toContain('space')
    expect(p.target).toBe('study')
  })
  it('switches workspace when asked and keeps a skipped item in the list, off', () => {
    const p = plan(d, world({ current: 'study' }), 'developer', 'config', { space: true })!
    const space = p.items.find((i) => i.key === 'space')!
    expect(space.on).toBe(false)
    expect(p.target).toBe('study')
    expect(plan(d, world({ current: 'study' }), 'developer', 'config', {})!.target).toBe('dev')
  })
  it('does not reopen a window that is already open', () => {
    const p = plan(d, world({ sets: { dev: [win('code')], study: [], reel: [] } }), 'developer', 'config', {})!
    expect(p.already).toEqual(['code'])
    expect(keys(p)).not.toContain('open:code')
  })
  it('blocks a document whose folder Memory does not allow', () => {
    const p = plan(d, world({ folderOk: (path) => !path.startsWith('~/Notes') }), 'meeting', 'config', {})!
    expect(p.blocked.some((b) => b.title.startsWith('Cannot open ') && b.act === 'memory')).toBe(true)
    expect(keys(p)).not.toContain('doc:standup')
  })
  it('returns null for an unknown mode', () => {
    expect(plan(d, world(), 'nope', 'config', {})).toBeNull()
  })
})

describe('check', () => {
  const draft = d.list[0]
  it('accepts a good name and rejects empty, duplicate and long ones', () => {
    expect(check(d, { ...draft, id: 'new', name: 'Evening Reading' })).toBe('')
    expect(check(d, { ...draft, id: 'new', name: '   ' })).not.toBe('')
    expect(check(d, { ...draft, id: 'new', name: ' STUDY ' })).not.toBe('')
    expect(check(d, { ...draft, id: 'developer', name: 'Developer' })).toBe('')
    expect(check(d, { ...draft, id: 'new', name: 'x'.repeat(40) })).toBe('')
    expect(check(d, { ...draft, id: 'new', name: 'x'.repeat(41) })).not.toBe('')
  })
})

describe('hintFor and memoryOf', () => {
  it('suggests a mode for a space and nothing for an unknown one', () => {
    expect(hintFor('study')?.mode).toBe('study')
    expect(hintFor('dev')?.key).toBe('dev')
    expect(hintFor('nowhere' as never)).toBeNull()
  })
  it('remembers the windows and settings the mode left behind, without the modes window', () => {
    const snap = { current: 'dev' as const, sets: { dev: [win('code'), win('modes')], study: [], reel: [] }, focus: true, focusMin: 25, rules: { ...DEFAULT_RULES, sound: false, previews: false }, muted: [] }
    const m = memoryOf(d.list[0], snap)
    expect(m.wins.map((x) => x.app)).toEqual(['code'])
    expect(m.cfg).toMatchObject({ sound: 'silent', previews: 'hide', focus: 'on', focusMin: 25, layout: 'build' })
  })
})

describe('parseModes', () => {
  const text = serializeModes(d)
  it('round-trips defaults', () => {
    expect(parseModes(text)).toEqual(d)
  })
  it('returns null for bad JSON or the wrong version and never throws', () => {
    for (const bad of [null, '', '{', '[]', '"x"', JSON.stringify({ v: 2, list: [] }), JSON.stringify({ v: 1 })]) expect(parseModes(bad)).toBeNull()
  })
  it('drops a mode with an unknown space or a path with .. or a credential', () => {
    const raw = JSON.parse(text) as ModesData
    const base = raw.list[5]
    raw.list.push({ ...base, id: 'a', name: 'A', space: 'mars' }, { ...base, id: 'b', name: 'B', space: 'dev', projectDir: '~/Projects/../.ssh' }, { ...base, id: 'c', name: 'C', space: 'dev', termDir: '/x/../y' }, { ...base, id: 'e', name: 'E', space: 'dev', projectDir: '~/.ssh/keys' }, { ...base, id: 'ok', name: 'Fine', space: 'dev' })
    const ids = parseModes(JSON.stringify({ v: 1, ...raw }))!.list.map((m) => m.id)
    expect(ids).toContain('ok')
    for (const gone of ['a', 'b', 'c', 'e']) expect(ids).not.toContain(gone)
  })
  it('restores a missing built-in mode and resets an unknown active id', () => {
    const raw = { v: 1, ...JSON.parse(text), active: 'ghost', list: JSON.parse(text).list.filter((m: { id: string }) => m.id !== 'study') }
    const out = parseModes(JSON.stringify(raw))!
    expect(out.list.some((m) => m.id === 'study')).toBe(true)
    expect(out.active).toBeNull()
  })
})

describe('preferred coding agent', () => {
  const withAgent = (agent: 'codex' | 'claude') => ({ ...d, list: d.list.map((x) => (x.id === 'developer' ? { ...x, agent } : x)) })
  const agents = (o: Partial<World['agents']> = {}): World['agents'] => ({ def: 'claude', name: (a) => a, ready: () => true, busy: [], ...o })
  it('offers to make a ready agent the default', () => {
    const p = plan(withAgent('codex'), world(), 'developer', 'config', {})!
    expect(p.items.find((i) => i.key === 'agent')).toMatchObject({ kind: 'setting', step: 4, op: { v: 'codex' }, title: 'Make codex the default agent' })
  })
  it('blocks one that is not set up, with a way to Agent Hub', () => {
    const p = plan(withAgent('codex'), world({ agents: agents({ ready: () => false }) }), 'developer', 'config', {})!
    expect(keys(p)).not.toContain('agent')
    expect(p.blocked.find((b) => b.act === 'hub')).toMatchObject({ title: 'codex is not set up', v: 'codex', label: 'Open Agent Hub' })
  })
  it('says nothing when it is already the default', () => {
    const p = plan(withAgent('claude'), world({ agents: agents({ ready: () => false }) }), 'developer', 'config', {})!
    expect(keys(p)).not.toContain('agent')
    expect(p.blocked.some((b) => b.act === 'hub')).toBe(false)
  })
  it('notes agents at work, and offers to let their approvals through Focus', () => {
    const w = world({ agents: agents({ busy: ['claude'] }) })
    expect(plan(d, w, 'study', 'config', {})!.notes[0]).toMatchObject({ title: 'claude is still at work', label: 'Let agent approvals through', act: 'allowAgent' })
    const p = plan(d, w, 'study', 'config', { '+agent': true })!
    expect(p.notes[0]).toMatchObject({ label: '', tone: 'mint' })
    expect((p.items.find((i) => i.key === 'allow')!.op as { v: Record<string, boolean> }).v.agent).toBe(true)
  })
  it('keeps a known stored agent and drops an unknown one', () => {
    const read = (agent: string) => parseModes(JSON.stringify({ v: 1, ...d, list: [{ ...d.list[0], agent }] }))!.list[0].agent
    expect(read('codex')).toBe('codex')
    expect(read('nope')).toBe('')
    expect(read('agy')).toBe('')
  })
})
